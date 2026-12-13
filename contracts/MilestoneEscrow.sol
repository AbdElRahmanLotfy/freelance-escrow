// SPDX-License-Identifier: UNLICENSED

// ─────────────────────────────────────────────────────────────
//  Copyright (c) 2026 Abdelrahman Lotfy. All rights reserved.
//  Source-available for evaluation and audit only.
//  Commercial deployment requires written permission.
//  See NOTICE for licensing terms.
// ─────────────────────────────────────────────────────────────
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IAavePool {
    function supply(
        address asset,
        uint256 amount,
        address onBehalfOf,
        uint16 referralCode
    ) external;
    function withdraw(
        address asset,
        uint256 amount,
        address to
    ) external returns (uint256);
}

interface IAToken is IERC20 {
    function scaledBalanceOf(address user) external view returns (uint256);
}

contract MilestoneEscrow is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum EscrowState {
        Created,
        InProgress,
        Released,
        Disputed
    }

    // ---------- Configuration (pilot constants) ----------
    uint256 public constant CLIENT_REVIEW_WINDOW = 7 days;
    uint256 public constant AUTO_RELEASE_WINDOW = 14 days;
    uint256 public constant REVISION_RESPONSE_WINDOW = 7 days;
    uint256 public constant MAX_REVISIONS = 5;
    uint256 public constant ARBITRATOR_FEE_BPS = 1000; // 10% of yield
    uint256 public constant FREELANCER_YIELD_BPS = 7000; // 70% of yield
    uint256 public constant BPS_DENOMINATOR = 10000;

    // ---------- Workflow flags ----------
    // Bit-packed inside `Milestone.flags` to keep storage tight:
    uint8 internal constant F_RELEASED = 1 << 0;
    uint8 internal constant F_DISPUTED = 1 << 1;
    uint8 internal constant F_REVISION_PENDING = 1 << 2;
    uint8 internal constant F_REVISION_EXPIRED = 1 << 3;

    struct Milestone {
        string name;
        uint256 amount;
        uint8 flags;
        uint256 workRevision;
        bytes32 workHash;
        uint256 workSubmittedAt;
        uint256 revisionDeadline;
    }

    struct EscrowDetails {
        string projectName;
        address client;
        address freelancer;
        address arbitrator;
        address yieldStrategy;
        uint256 totalAmount;
        EscrowState state;
        bool yieldActive;
        uint256 scaledATokenShares;
        Milestone[] milestones;
    }

    IERC20 public immutable stablecoin;
    IAToken public immutable aToken;
    mapping(uint256 => EscrowDetails) public escrows;
    uint256 public escrowCounter;
    bool public isPaused;
    uint256 public totalYieldPrincipal;
    uint256 public totalScaledATokenShares;

    // ---------- Events ----------
    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed client,
        address indexed freelancer,
        uint256 milestoneCount
    );
    event EscrowFunded(
        uint256 indexed escrowId,
        uint256 amount,
        bool yieldActive
    );

    event WorkSubmitted(
        uint256 indexed escrowId,
        uint256 indexed milestoneIndex,
        uint256 revision,
        bytes32 workHash,
        string ipfsURI,
        uint256 submittedAt
    );

    event RevisionRequested(
        uint256 indexed escrowId,
        uint256 indexed milestoneIndex,
        uint256 currentRevision,
        uint256 revisionDeadline,
        uint256 requestedAt
    );

    event RevisionForfeited(
        uint256 indexed escrowId,
        uint256 indexed milestoneIndex,
        uint256 finalRevision,
        uint256 timestamp
    );

    event MilestoneReleased(
        uint256 indexed escrowId,
        uint256 milestoneIndex,
        address indexed freelancer,
        uint256 amount,
        uint256 yieldBonus
    );
    event DisputeRaised(
        uint256 indexed escrowId,
        uint256 milestoneIndex,
        address indexed raisedBy
    );
    event DisputeResolved(
        uint256 indexed escrowId,
        uint256 milestoneIndex,
        address indexed winner,
        uint256 amount,
        uint256 arbitratorFee
    );
    event Paused(address indexed account);
    event Unpaused(address indexed account);

    // ---------- Modifiers ----------
    modifier onlyClient(uint256 _escrowId) {
        require(msg.sender == escrows[_escrowId].client, "Only client");
        _;
    }
    modifier onlyFreelancer(uint256 _escrowId) {
        require(msg.sender == escrows[_escrowId].freelancer, "Only freelancer");
        _;
    }
    modifier onlyArbitrator(uint256 _escrowId) {
        require(msg.sender == escrows[_escrowId].arbitrator, "Only arbitrator");
        _;
    }
    modifier inState(uint256 _escrowId, EscrowState _state) {
        require(escrows[_escrowId].state == _state, "Invalid state");
        _;
    }
    modifier notPaused() {
        require(!isPaused, "Paused");
        _;
    }

    constructor(address _stablecoin, address _aToken) Ownable(msg.sender) {
        require(_stablecoin != address(0), "Invalid stablecoin");
        require(_aToken != address(0), "Invalid aToken");
        stablecoin = IERC20(_stablecoin);
        aToken = IAToken(_aToken);
    }

    // =============================================================
    //                       CREATE ESCROW
    // =============================================================

    function createEscrow(
        string calldata _projectName,
        address _freelancer,
        address _arbitrator,
        address _yieldStrategy,
        string[] calldata _milestoneNames,
        uint256[] calldata _milestoneAmounts
    ) external notPaused {
        require(_freelancer != address(0), "Invalid freelancer");
        require(_arbitrator != address(0), "Invalid arbitrator");
        require(_freelancer != msg.sender, "Cannot hire yourself");
        require(_milestoneAmounts.length > 0, "No milestones");
        require(
            _milestoneNames.length == _milestoneAmounts.length,
            "Length mismatch"
        );

        uint256 total = 0;
        for (uint256 i = 0; i < _milestoneAmounts.length; i++) {
            require(_milestoneAmounts[i] > 0, "Milestone amount must be > 0");
            total += _milestoneAmounts[i];
        }

        EscrowDetails storage escrow = escrows[escrowCounter];
        escrow.projectName = _projectName;
        escrow.client = msg.sender;
        escrow.freelancer = _freelancer;
        escrow.arbitrator = _arbitrator;
        escrow.yieldStrategy = _yieldStrategy;
        escrow.totalAmount = total;
        escrow.state = EscrowState.Created;

        for (uint256 i = 0; i < _milestoneAmounts.length; i++) {
            escrow.milestones.push(
                Milestone({
                    name: _milestoneNames[i],
                    amount: _milestoneAmounts[i],
                    flags: 0,
                    workRevision: 0,
                    workHash: bytes32(0),
                    workSubmittedAt: 0,
                    revisionDeadline: 0
                })
            );
        }

        emit EscrowCreated(
            escrowCounter,
            msg.sender,
            _freelancer,
            _milestoneAmounts.length
        );
        escrowCounter++;
    }

    // =============================================================
    //                       FUND ESCROW
    // =============================================================

    function fundEscrow(
        uint256 _escrowId,
        uint256 _amount
    )
        external
        onlyClient(_escrowId)
        inState(_escrowId, EscrowState.Created)
        nonReentrant
        notPaused
    {
        EscrowDetails storage escrow = escrows[_escrowId];
        require(_amount == escrow.totalAmount, "Amount mismatch");

        stablecoin.safeTransferFrom(msg.sender, address(this), _amount);

        if (escrow.yieldStrategy != address(0)) {
            escrow.yieldActive = _depositToYield(_amount, _escrowId);
        }

        escrow.state = EscrowState.InProgress;
        emit EscrowFunded(_escrowId, _amount, escrow.yieldActive);
    }

    function _depositToYield(
        uint256 _amount,
        uint256 _escrowId
    ) internal returns (bool) {
        EscrowDetails storage escrow = escrows[_escrowId];
        uint256 scaledBefore = aToken.scaledBalanceOf(address(this));
        stablecoin.forceApprove(escrow.yieldStrategy, _amount);

        try
            IAavePool(escrow.yieldStrategy).supply(
                address(stablecoin),
                _amount,
                address(this),
                0
            )
        {
            stablecoin.forceApprove(escrow.yieldStrategy, 0);
            uint256 scaledAfter = aToken.scaledBalanceOf(address(this));
            require(scaledAfter > scaledBefore, "No aToken received");
            uint256 shares = scaledAfter - scaledBefore;
            escrow.scaledATokenShares = shares;
            totalScaledATokenShares += shares;
            totalYieldPrincipal += _amount;
            return true;
        } catch {
            stablecoin.forceApprove(escrow.yieldStrategy, 0);
            return false;
        }
    }

    // =============================================================
    //                    SUBMIT WORK (PoW)
    // =============================================================

    function submitMilestone(
        uint256 _escrowId,
        uint256 _index,
        bytes32 _workHash,
        string calldata _workURI
    )
        external
        onlyFreelancer(_escrowId)
        inState(_escrowId, EscrowState.InProgress)
        notPaused
    {
        Milestone storage m = escrows[_escrowId].milestones[_index];
        require(!_isReleased(m), "Released");
        require(!_isDisputed(m), "Disputed");
        require(
            !_isRevisionExpired(m),
            "Revision window expired; client must forfeit or dispute"
        );
        require(_workHash != bytes32(0), "Empty hash");

        if (m.workRevision == 0) {
            // first submission
        } else {
            require(_isRevisionPending(m), "No revision requested");
            require(
                block.timestamp <= m.revisionDeadline,
                "Revision deadline passed"
            );
            m.flags &= ~F_REVISION_PENDING;
        }

        require(m.workRevision < MAX_REVISIONS, "Max revisions reached");

        m.workHash = _workHash;
        m.workRevision += 1;
        m.workSubmittedAt = block.timestamp;
        m.revisionDeadline = 0;

        emit WorkSubmitted(
            _escrowId,
            _index,
            m.workRevision,
            _workHash,
            _workURI,
            block.timestamp
        );
    }

    // =============================================================
    //                    REQUEST REVISION (client)
    // =============================================================

    function requestRevision(
        uint256 _escrowId,
        uint256 _index
    )
        external
        onlyClient(_escrowId)
        inState(_escrowId, EscrowState.InProgress)
        notPaused
    {
        Milestone storage m = escrows[_escrowId].milestones[_index];
        require(m.workRevision > 0, "No work submitted");
        require(!_isReleased(m), "Released");
        require(!_isDisputed(m), "Disputed");
        require(!_isRevisionPending(m), "Revision already pending");
        require(m.workRevision < MAX_REVISIONS, "Max revisions reached");

        m.flags |= F_REVISION_PENDING;
        m.revisionDeadline = block.timestamp + REVISION_RESPONSE_WINDOW;

        emit RevisionRequested(
            _escrowId,
            _index,
            m.workRevision,
            m.revisionDeadline,
            block.timestamp
        );
    }

    // =============================================================
    //                    FORFEIT REVISION (client, post-timeout)
    // =============================================================
    //
    // If the freelancer fails to submit the requested revision before
    // the deadline, the client may forfeit the revision. The current
    // submission is then treated as final: normal release/auto-release
    // rules apply, counting from `workSubmittedAt`.

    function forfeitRevision(
        uint256 _escrowId,
        uint256 _index
    )
        external
        onlyClient(_escrowId)
        inState(_escrowId, EscrowState.InProgress)
        notPaused
    {
        Milestone storage m = escrows[_escrowId].milestones[_index];
        require(_isRevisionPending(m), "No revision pending");
        require(block.timestamp > m.revisionDeadline, "Deadline not passed");

        m.flags &= ~F_REVISION_PENDING;
        m.flags |= F_REVISION_EXPIRED;
        m.revisionDeadline = 0;

        emit RevisionForfeited(
            _escrowId,
            _index,
            m.workRevision,
            block.timestamp
        );
    }

    // =============================================================
    //                    RELEASE / AUTO-RELEASE
    // =============================================================

    function releaseMilestone(
        uint256 _escrowId,
        uint256 _index
    )
        external
        onlyClient(_escrowId)
        inState(_escrowId, EscrowState.InProgress)
        nonReentrant
        notPaused
    {
        EscrowDetails storage escrow = escrows[_escrowId];
        Milestone storage m = escrow.milestones[_index];

        require(!_isReleased(m), "Released");
        require(!_isDisputed(m), "Disputed");
        require(!_isRevisionPending(m), "Revision pending");
        require(m.workRevision > 0, "No work submitted");
        require(
            block.timestamp >= m.workSubmittedAt + CLIENT_REVIEW_WINDOW,
            "7-day review not finished"
        );

        _processRelease(_escrowId, _index, escrow.freelancer);
    }

    function autoReleaseMilestone(
        uint256 _escrowId,
        uint256 _index
    )
        external
        inState(_escrowId, EscrowState.InProgress)
        nonReentrant
        notPaused
    {
        EscrowDetails storage escrow = escrows[_escrowId];
        Milestone storage m = escrow.milestones[_index];

        require(!_isReleased(m), "Released");
        require(!_isDisputed(m), "Disputed");
        require(!_isRevisionPending(m), "Revision pending");
        require(m.workRevision > 0, "No work submitted");
        require(
            block.timestamp >= m.workSubmittedAt + AUTO_RELEASE_WINDOW,
            "14-day window not passed"
        );

        _processRelease(_escrowId, _index, escrow.freelancer);
    }

    // =============================================================
    //                INTERNAL: SHARE ACCOUNTING + RELEASE
    // =============================================================

    function _isFinalUnreleasedMilestone(
        uint256 _escrowId,
        uint256 _index
    ) internal view returns (bool) {
        EscrowDetails storage escrow = escrows[_escrowId];
        for (uint256 i = 0; i < escrow.milestones.length; i++) {
            if (i == _index) continue;
            Milestone storage other = escrow.milestones[i];
            if (!_isReleased(other) && !_isDisputed(other)) {
                return false;
            }
        }
        return true;
    }

    function _sharesToWithdraw(
        uint256 _escrowId,
        uint256 _principal,
        bool _isFinal
    ) internal view returns (uint256) {
        EscrowDetails storage escrow = escrows[_escrowId];
        if (_isFinal) return escrow.scaledATokenShares;
        return (escrow.scaledATokenShares * _principal) / escrow.totalAmount;
    }

    function _processRelease(
        uint256 _escrowId,
        uint256 _index,
        address _recipient
    ) internal {
        EscrowDetails storage escrow = escrows[_escrowId];
        Milestone storage m = escrow.milestones[_index];

        m.flags |= F_RELEASED;
        m.flags &= ~F_REVISION_PENDING;

        uint256 principal = m.amount;
        uint256 yieldEarned = 0;

        if (escrow.yieldActive && escrow.scaledATokenShares > 0) {
            (uint256 shares, uint256 yieldOut) = _withdrawShares(
                _escrowId,
                _index,
                principal
            );
            yieldEarned = yieldOut;
            escrow.scaledATokenShares -= shares;
            totalScaledATokenShares -= shares;
            totalYieldPrincipal -= principal;
            escrow.totalAmount -= principal;
        }

        uint256 freelancerBonus = (yieldEarned * FREELANCER_YIELD_BPS) /
            BPS_DENOMINATOR;
        uint256 clientDiscount = yieldEarned - freelancerBonus;

        stablecoin.safeTransfer(_recipient, principal + freelancerBonus);
        if (clientDiscount > 0)
            stablecoin.safeTransfer(escrow.client, clientDiscount);

        if (_allReleased(escrow)) escrow.state = EscrowState.Released;

        emit MilestoneReleased(
            _escrowId,
            _index,
            _recipient,
            principal,
            freelancerBonus
        );
    }

    function _withdrawShares(
        uint256 _escrowId,
        uint256 _index,
        uint256 _principal
    ) internal returns (uint256 shares, uint256 yieldEarned) {
        EscrowDetails storage escrow = escrows[_escrowId];
        bool isFinal = _isFinalUnreleasedMilestone(_escrowId, _index);
        shares = _sharesToWithdraw(_escrowId, _principal, isFinal);

        uint256 aggregate = aToken.balanceOf(address(this));
        uint256 value = (aggregate * shares) / totalScaledATokenShares;
        if (value < _principal) value = _principal;

        uint256 withdrawn = IAavePool(escrow.yieldStrategy).withdraw(
            address(stablecoin),
            value,
            address(this)
        );
        yieldEarned = withdrawn > _principal ? withdrawn - _principal : 0;
    }

    function _allReleased(
        EscrowDetails storage escrow
    ) internal view returns (bool) {
        for (uint256 i = 0; i < escrow.milestones.length; i++) {
            if (!_isReleased(escrow.milestones[i])) return false;
        }
        return true;
    }

    // =============================================================
    //                    DISPUTES
    // =============================================================

    function raiseDispute(
        uint256 _escrowId,
        uint256 _index
    ) external inState(_escrowId, EscrowState.InProgress) notPaused {
        EscrowDetails storage escrow = escrows[_escrowId];
        Milestone storage m = escrow.milestones[_index];

        require(
            msg.sender == escrow.client || msg.sender == escrow.freelancer,
            "Not involved"
        );
        require(!_isReleased(m), "Released");
        require(!_isDisputed(m), "Already disputed");
        require(m.workRevision > 0, "No work submitted");

        m.flags |= F_DISPUTED;
        m.flags &= ~F_REVISION_PENDING;

        emit DisputeRaised(_escrowId, _index, msg.sender);
    }

    function resolveDispute(
        uint256 _escrowId,
        uint256 _index,
        address _winner
    )
        external
        onlyArbitrator(_escrowId)
        inState(_escrowId, EscrowState.InProgress)
        nonReentrant
        notPaused
    {
        EscrowDetails storage escrow = escrows[_escrowId];
        Milestone storage m = escrow.milestones[_index];

        require(_isDisputed(m), "Not disputed");
        require(
            _winner == escrow.client || _winner == escrow.freelancer,
            "Invalid winner"
        );

        m.flags &= ~F_DISPUTED;
        m.flags |= F_RELEASED;

        uint256 principal = m.amount;
        uint256 yieldEarned = 0;

        if (escrow.yieldActive && escrow.scaledATokenShares > 0) {
            (uint256 shares, uint256 yieldOut) = _withdrawShares(
                _escrowId,
                _index,
                principal
            );
            yieldEarned = yieldOut;
            escrow.scaledATokenShares -= shares;
            totalScaledATokenShares -= shares;
            totalYieldPrincipal -= principal;
            escrow.totalAmount -= principal;
        }

        uint256 arbitratorFee = (yieldEarned * ARBITRATOR_FEE_BPS) /
            BPS_DENOMINATOR;
        uint256 winnerYield = yieldEarned - arbitratorFee;

        stablecoin.safeTransfer(_winner, principal + winnerYield);
        if (arbitratorFee > 0)
            stablecoin.safeTransfer(escrow.arbitrator, arbitratorFee);

        if (_allReleased(escrow)) escrow.state = EscrowState.Released;

        emit DisputeResolved(
            _escrowId,
            _index,
            _winner,
            principal + winnerYield,
            arbitratorFee
        );
    }

    // =============================================================
    //                    ADMIN / VIEWS / HELPERS
    // =============================================================

    function pause() external onlyOwner {
        isPaused = true;
        emit Paused(msg.sender);
    }
    function unpause() external onlyOwner {
        isPaused = false;
        emit Unpaused(msg.sender);
    }
    function getEscrow(
        uint256 _escrowId
    ) external view returns (EscrowDetails memory) {
        return escrows[_escrowId];
    }
    function getEscrowCount() external view returns (uint256) {
        return escrowCounter;
    }

    // Public flag helpers so frontends don't need to decode bitfields.
    function milestoneStatus(
        uint256 _escrowId,
        uint256 _index
    )
        external
        view
        returns (
            bool released,
            bool disputed,
            bool revisionPending,
            bool revisionExpired
        )
    {
        Milestone storage m = escrows[_escrowId].milestones[_index];
        return (
            _isReleased(m),
            _isDisputed(m),
            _isRevisionPending(m),
            _isRevisionExpired(m)
        );
    }

    // ---------- flag helpers ----------
    function _isReleased(Milestone storage m) internal view returns (bool) {
        return m.flags & F_RELEASED != 0;
    }
    function _isDisputed(Milestone storage m) internal view returns (bool) {
        return m.flags & F_DISPUTED != 0;
    }
    function _isRevisionPending(
        Milestone storage m
    ) internal view returns (bool) {
        return m.flags & F_REVISION_PENDING != 0;
    }
    function _isRevisionExpired(
        Milestone storage m
    ) internal view returns (bool) {
        return m.flags & F_REVISION_EXPIRED != 0;
    }
}
