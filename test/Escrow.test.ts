import { describe, it } from "node:test";
import assert from "node:assert/strict";
import hre from "hardhat";
import { getAddress, parseUnits, type Address } from "viem";

interface EscrowDetails {
  client: Address;
  freelancer: Address;
  arbitrator: Address;
  amount: bigint;
  yieldEarned: bigint;
  startTime: bigint;
  duration: bigint;
  state: number;
  clientDisputed: boolean;
  freelancerDisputed: boolean;
  yieldActive: boolean;
  scaledATokenShares: bigint;
}

const USDC = (amount: string) => parseUnits(amount, 6);
const WEEK = 7n * 24n * 60n * 60n;

describe("EscrowWithYield", async function () {
  const { viem, networkHelpers } = await hre.network.getOrCreate();

  async function deployEscrowFixture() {
    const [client, freelancer, arbitrator, other] =
      await viem.getWalletClients();
    const publicClient = await viem.getPublicClient();

    const mockUSDC = await viem.deployContract("MockERC20", [
      "USD Coin",
      "USDC",
      6,
    ]);
    const mockAToken = await viem.deployContract("MockAToken", [
      "Aave USDC",
      "aUSDC",
      6,
    ]);
    const mockAavePool = await viem.deployContract("MockAavePool", [
      mockUSDC.address,
      mockAToken.address,
    ]);

    const escrow = await viem.deployContract("EscrowWithYield", [
      mockUSDC.address,
      mockAavePool.address,
      mockAToken.address,
    ]);

    await mockUSDC.write.mint([client.account.address, USDC("10000")]);

    return {
      escrow,
      mockUSDC,
      mockAToken,
      mockAavePool,
      client,
      freelancer,
      arbitrator,
      other,
      publicClient,
    };
  }

  type Fixture = Awaited<ReturnType<typeof deployEscrowFixture>>;

  async function getEscrowCount(escrow: Fixture["escrow"]): Promise<bigint> {
    return (await escrow.read.getEscrowCount()) as bigint;
  }

  async function getEscrowYieldValue(
    escrow: Fixture["escrow"],
    escrowId: bigint,
  ): Promise<readonly [bigint, bigint, bigint]> {
    return (await escrow.read.getEscrowYieldValue([escrowId])) as readonly [
      bigint,
      bigint,
      bigint,
    ];
  }

  async function createAndFund(
    f: Fixture,
    amount: bigint,
    duration: bigint = WEEK,
    freelancerAddress?: Address,
  ): Promise<bigint> {
    const { escrow, mockUSDC, client, freelancer, arbitrator } = f;
    const hiredFreelancer = freelancerAddress ?? freelancer.account.address;

    await escrow.write.createEscrow(
      [hiredFreelancer, arbitrator.account.address, duration],
      { account: client.account },
    );

    const escrowId = (await getEscrowCount(escrow)) - 1n;

    await mockUSDC.write.approve([escrow.address, amount], {
      account: client.account,
    });
    await escrow.write.fundEscrow([escrowId, amount], {
      account: client.account,
    });

    return escrowId;
  }

  async function simulateYield(f: Fixture, amount: bigint) {
    await f.mockAavePool.write.simulateYield([f.escrow.address, amount]);
  }

  // =============================================================
  // 1. CREATE ESCROW
  // =============================================================
  await it("Should create an escrow", async () => {
    const { escrow, client, freelancer, arbitrator } =
      await networkHelpers.loadFixture(deployEscrowFixture);

    await escrow.write.createEscrow(
      [freelancer.account.address, arbitrator.account.address, WEEK],
      { account: client.account },
    );

    const details = (await escrow.read.getEscrow([0n])) as EscrowDetails;

    assert.equal(
      getAddress(details.client),
      getAddress(client.account.address),
    );
    assert.equal(
      getAddress(details.freelancer),
      getAddress(freelancer.account.address),
    );
    assert.equal(
      getAddress(details.arbitrator),
      getAddress(arbitrator.account.address),
    );
    assert.equal(details.amount, 0n);
    assert.equal(details.state, 0);
    assert.equal(details.yieldActive, false);
  });

  // =============================================================
  // 2. FUND ESCROW
  // =============================================================
  await it("Should fund an escrow and record Aave shares", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockAToken } = f;
    const amount = USDC("1000");
    const escrowId = await createAndFund(f, amount);

    const details = (await escrow.read.getEscrow([escrowId])) as EscrowDetails;

    assert.equal(details.amount, amount);
    assert.equal(details.state, 1);
    assert.equal(details.yieldActive, true);
    assert.equal(details.scaledATokenShares, amount);
    assert.equal(await escrow.read.getTotalYieldPrincipal(), amount);
    assert.equal(await escrow.read.getTotalScaledATokenShares(), amount);
    assert.equal(await mockAToken.read.balanceOf([escrow.address]), amount);
    assert.equal(await escrow.read.getATokenBalance(), amount);
  });

  // =============================================================
  // 3. CALCULATE YIELD
  // =============================================================
  await it("Should calculate accrued yield correctly", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const principal = USDC("1000");
    const yieldAmount = USDC("100");

    const escrowId = await createAndFund(f, principal);
    await simulateYield(f, yieldAmount);

    const [calcPrincipal, currentValue, currentYield] =
      await getEscrowYieldValue(f.escrow, escrowId);

    assert.equal(calcPrincipal, principal);
    assert.equal(currentValue, USDC("1100"));
    assert.equal(currentYield, yieldAmount);
  });

  // =============================================================
  // 4. START WORK
  // =============================================================
  await it("Should start work", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const escrowId = await createAndFund(f, USDC("1000"));

    await f.escrow.write.startWork([escrowId], { account: f.client.account });

    const details = (await f.escrow.read.getEscrow([
      escrowId,
    ])) as EscrowDetails;
    assert.equal(details.state, 2);
    assert.ok(details.startTime > 0n);
  });

  // =============================================================
  // 5. RELEASE 70/30
  // =============================================================
  await it("Should distribute yield 70/30 on release", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, freelancer } = f;
    const principal = USDC("1000");
    const yieldAmount = USDC("100");

    const escrowId = await createAndFund(f, principal);
    await escrow.write.startWork([escrowId], { account: client.account });
    await simulateYield(f, yieldAmount);
    await networkHelpers.time.increase(Number(WEEK));

    const freelancerBefore = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientBefore = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    await escrow.write.releasePayment([escrowId], { account: client.account });

    const freelancerAfter = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientAfter = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    assert.equal(freelancerAfter - freelancerBefore, USDC("1070"));
    assert.equal(clientAfter - clientBefore, USDC("30"));

    const details = (await escrow.read.getEscrow([escrowId])) as EscrowDetails;
    assert.equal(details.state, 3);
    assert.equal(details.amount, 0n);
    assert.equal(details.yieldEarned, yieldAmount);
    assert.equal(details.yieldActive, false);
    assert.equal(await escrow.read.getTotalYieldPrincipal(), 0n);
    assert.equal(await escrow.read.getTotalScaledATokenShares(), 0n);
  });

  // =============================================================
  // 6. RELEASE WITHOUT YIELD
  // =============================================================
  await it("Should release principal when no yield is earned", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const principal = USDC("1000");
    const escrowId = await createAndFund(f, principal);

    await f.escrow.write.startWork([escrowId], { account: f.client.account });
    await networkHelpers.time.increase(Number(WEEK));

    const before = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;

    await f.escrow.write.releasePayment([escrowId], {
      account: f.client.account,
    });

    const after = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;

    assert.equal(after - before, principal);

    const details = (await f.escrow.read.getEscrow([
      escrowId,
    ])) as EscrowDetails;
    assert.equal(details.state, 3);
    assert.equal(details.yieldEarned, 0n);
  });

  // =============================================================
  // 7. REFUND WITH YIELD
  // =============================================================
  await it("Should return principal and all yield on refund", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const principal = USDC("1000");
    const yieldAmount = USDC("100");

    const escrowId = await createAndFund(f, principal);
    await f.escrow.write.startWork([escrowId], { account: f.client.account });
    await simulateYield(f, yieldAmount);

    const before = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    await f.escrow.write.refundClient([escrowId], {
      account: f.client.account,
    });

    const after = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    assert.equal(after - before, principal + yieldAmount);

    const details = (await f.escrow.read.getEscrow([
      escrowId,
    ])) as EscrowDetails;
    assert.equal(details.state, 4);
    assert.equal(details.amount, 0n);
    assert.equal(details.yieldEarned, yieldAmount);
    assert.equal(await f.escrow.read.getTotalYieldPrincipal(), 0n);
    assert.equal(await f.escrow.read.getTotalScaledATokenShares(), 0n);
  });

  // =============================================================
  // 8. REFUND WITHOUT YIELD
  // =============================================================
  await it("Should refund principal when no yield is earned", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const principal = USDC("1000");
    const escrowId = await createAndFund(f, principal);

    await f.escrow.write.startWork([escrowId], { account: f.client.account });

    const before = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    await f.escrow.write.refundClient([escrowId], {
      account: f.client.account,
    });

    const after = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    assert.equal(after - before, principal);

    const details = (await f.escrow.read.getEscrow([
      escrowId,
    ])) as EscrowDetails;
    assert.equal(details.state, 4);
    assert.equal(details.yieldEarned, 0n);
  });

  // =============================================================
  // 9. RAISE DISPUTE
  // =============================================================
  await it("Should allow the client to raise a dispute", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const escrowId = await createAndFund(f, USDC("1000"));

    await f.escrow.write.startWork([escrowId], { account: f.client.account });
    await f.escrow.write.raiseDispute([escrowId], {
      account: f.client.account,
    });

    const details = (await f.escrow.read.getEscrow([
      escrowId,
    ])) as EscrowDetails;
    assert.equal(details.state, 5);
    assert.equal(details.clientDisputed, true);
    assert.equal(details.yieldActive, true);
  });

  // =============================================================
  // 10. DISPUTE: ARBITRATOR 10%
  // =============================================================
  await it("Should distribute dispute yield correctly", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, freelancer, arbitrator } = f;
    const principal = USDC("1000");
    const yieldAmount = USDC("100");

    const escrowId = await createAndFund(f, principal);
    await escrow.write.startWork([escrowId], { account: client.account });
    await simulateYield(f, yieldAmount);
    await escrow.write.raiseDispute([escrowId], { account: client.account });

    const arbitratorBefore = (await mockUSDC.read.balanceOf([
      arbitrator.account.address,
    ])) as bigint;
    const freelancerBefore = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;

    await escrow.write.resolveDispute([escrowId, freelancer.account.address], {
      account: arbitrator.account,
    });

    const arbitratorAfter = (await mockUSDC.read.balanceOf([
      arbitrator.account.address,
    ])) as bigint;
    const freelancerAfter = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;

    assert.equal(arbitratorAfter - arbitratorBefore, USDC("10"));
    assert.equal(freelancerAfter - freelancerBefore, USDC("1090"));

    const details = (await escrow.read.getEscrow([escrowId])) as EscrowDetails;
    assert.equal(details.state, 3);
    assert.equal(details.yieldEarned, yieldAmount);
    assert.equal(details.amount, 0n);
  });

  // =============================================================
  // 11. DISPUTE WON BY CLIENT
  // =============================================================
  await it("Should allow the client to win a dispute", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, arbitrator } = f;
    const principal = USDC("1000");
    const yieldAmount = USDC("100");

    const escrowId = await createAndFund(f, principal);
    await escrow.write.startWork([escrowId], { account: client.account });
    await simulateYield(f, yieldAmount);
    await escrow.write.raiseDispute([escrowId], { account: client.account });

    const before = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    await escrow.write.resolveDispute([escrowId, client.account.address], {
      account: arbitrator.account,
    });

    const after = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    assert.equal(after - before, USDC("1090"));
    assert.equal(
      await mockUSDC.read.balanceOf([arbitrator.account.address]),
      USDC("10"),
    );

    const details = (await escrow.read.getEscrow([escrowId])) as EscrowDetails;
    assert.equal(details.state, 3);
  });

  // =============================================================
  // 12. MULTIPLE ESCROWS SHARE AAVE
  // =============================================================
  await it("Should account for multiple escrows sharing Aave", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, other } = f;

    await createAndFund(f, USDC("1000"));
    await createAndFund(f, USDC("2000"), WEEK, other.account.address);

    assert.equal(await escrow.read.getTotalYieldPrincipal(), USDC("3000"));
    assert.equal(await escrow.read.getTotalScaledATokenShares(), USDC("3000"));

    await simulateYield(f, USDC("300"));

    const [, value0, yield0] = await getEscrowYieldValue(escrow, 0n);
    const [, value1, yield1] = await getEscrowYieldValue(escrow, 1n);

    assert.equal(value0, USDC("1100"));
    assert.equal(yield0, USDC("100"));
    assert.equal(value1, USDC("2200"));
    assert.equal(yield1, USDC("200"));
  });

  // =============================================================
  // 13. WITHDRAW WITHOUT CORRUPTING
  // =============================================================
  await it("Should preserve remaining escrow accounting after withdrawal", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, client, other } = f;
    const amount2 = USDC("2000");

    await createAndFund(f, USDC("1000"));
    await createAndFund(f, amount2, WEEK, other.account.address);
    await simulateYield(f, USDC("300"));

    await escrow.write.startWork([0n], { account: client.account });
    await networkHelpers.time.increase(Number(WEEK));
    await escrow.write.releasePayment([0n], { account: client.account });

    assert.equal(await escrow.read.getTotalYieldPrincipal(), amount2);
    assert.equal(await escrow.read.getTotalScaledATokenShares(), amount2);

    const [, value, yieldEarned] = await getEscrowYieldValue(escrow, 1n);
    assert.equal(value, USDC("2200"));
    assert.equal(yieldEarned, USDC("200"));
  });

  // =============================================================
  // 14. CANNOT RELEASE EARLY
  // =============================================================
  await it("Should reject release before the duration expires", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const escrowId = await createAndFund(f, USDC("1000"));

    await f.escrow.write.startWork([escrowId], { account: f.client.account });

    await assert.rejects(
      f.escrow.write.releasePayment([escrowId], {
        account: f.client.account,
      }),
    );
  });

  // =============================================================
  // 15. ONLY CLIENT CAN FUND
  // =============================================================
  await it("Should prevent a non-client from funding an escrow", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);

    await f.escrow.write.createEscrow(
      [f.freelancer.account.address, f.arbitrator.account.address, WEEK],
      { account: f.client.account },
    );

    await assert.rejects(
      f.escrow.write.fundEscrow([0n, USDC("1000")], {
        account: f.freelancer.account,
      }),
    );
  });

  // =============================================================
  // 16. UNRELATED CANNOT DISPUTE
  // =============================================================
  await it("Should prevent an unrelated account from raising a dispute", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const escrowId = await createAndFund(f, USDC("1000"));

    await f.escrow.write.startWork([escrowId], { account: f.client.account });

    await assert.rejects(
      f.escrow.write.raiseDispute([escrowId], { account: f.other.account }),
    );
  });

  // =============================================================
  // 17. ONLY ARBITRATOR CAN RESOLVE
  // =============================================================
  await it("Should prevent a non-arbitrator from resolving a dispute", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const escrowId = await createAndFund(f, USDC("1000"));

    await f.escrow.write.startWork([escrowId], { account: f.client.account });
    await f.escrow.write.raiseDispute([escrowId], {
      account: f.client.account,
    });

    await assert.rejects(
      f.escrow.write.resolveDispute([escrowId, f.freelancer.account.address], {
        account: f.other.account,
      }),
    );
  });

  // =============================================================
  // 18. PAUSE / UNPAUSE
  // =============================================================
  await it("Should pause and unpause the protocol", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);

    await f.escrow.write.pause([], { account: f.client.account });
    assert.equal(await f.escrow.read.isPaused(), true);

    await f.escrow.write.unpause([], { account: f.client.account });
    assert.equal(await f.escrow.read.isPaused(), false);
  });

  // =============================================================
  // 19. PAUSED CANNOT CREATE
  // =============================================================
  await it("Should prevent creating escrows while paused", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);

    await f.escrow.write.pause([], { account: f.client.account });

    await assert.rejects(
      f.escrow.write.createEscrow(
        [f.freelancer.account.address, f.arbitrator.account.address, WEEK],
        { account: f.client.account },
      ),
    );
  });

  // =============================================================
  // 20. ROUNDING — 1 WEI YIELD
  // =============================================================
  await it("Should handle 1 wei of yield without losing funds", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, freelancer } = f;
    const principal = USDC("1000");

    const escrowId = await createAndFund(f, principal);
    await escrow.write.startWork([escrowId], { account: client.account });
    await simulateYield(f, 1n);
    await networkHelpers.time.increase(Number(WEEK));

    const freelancerBefore = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientBefore = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    await escrow.write.releasePayment([escrowId], { account: client.account });

    const freelancerAfter = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientAfter = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    // (1 * 70) / 100 = 0 → freelancer gets no bonus
    // clientDiscount = 1 - 0 = 1 → client gets 1 wei
    assert.equal(freelancerAfter - freelancerBefore, principal);
    assert.equal(clientAfter - clientBefore, 1n);

    const details = (await escrow.read.getEscrow([escrowId])) as EscrowDetails;
    assert.equal(details.state, 3);
    assert.equal(details.yieldEarned, 1n);
    assert.equal(await escrow.read.getTotalYieldPrincipal(), 0n);
    assert.equal(await escrow.read.getTotalScaledATokenShares(), 0n);
  });

  // =============================================================
  // 21. ROUNDING — 10 UNITS
  // =============================================================
  await it("Should split yield correctly when 70/30 is exact", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, freelancer } = f;
    const principal = USDC("1000");

    const escrowId = await createAndFund(f, principal);
    await escrow.write.startWork([escrowId], { account: client.account });
    await simulateYield(f, 10n);
    await networkHelpers.time.increase(Number(WEEK));

    const freelancerBefore = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientBefore = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    await escrow.write.releasePayment([escrowId], { account: client.account });

    const freelancerAfter = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const clientAfter = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    // (10 * 70) / 100 = 7 → freelancer
    // 10 - 7 = 3 → client
    assert.equal(freelancerAfter - freelancerBefore, principal + 7n);
    assert.equal(clientAfter - clientBefore, 3n);
  });
});
