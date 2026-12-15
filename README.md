# 🏗️ Decentralized Escrow Protocol

**A non-custodial, yield-bearing escrow primitive for B2B and freelance payments.**

> The escrow is the product. Yield, arbitration, fees, and proof-of-delivery are pluggable modules the parties select per deal — not features the protocol imposes.

---

## 📍 Current Checkpoint (MVP + Enterprise Polish)

Two contracts deployed and verified on **Base Sepolia**. 46 passing tests. The frontend is live and wired to the latest contracts. This is a working demo, not a production system — see [Status & Limitations](#-status--limitations).

### **Live Links**

- **Live Demo:** <https://freelance-escrow-rose.vercel.app>
- **Single Escrow UI:** `/` (For freelance/DAO payments)
- **Milestone Escrow UI:** `/milestones` (For BIM/Construction workflows)

### **Deployed Smart Contracts (Base Sepolia — Chain ID 84532)**

| Contract            | Address                                      | BaseScan                                                                                     | Sourcify                                                                                     |
| :------------------ | :------------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **EscrowWithYield** | `0x86be0245212EDc8CCf29acdA144bc14d70db9b42` | [View](https://sepolia.basescan.org/address/0x86be0245212EDc8CCf29acdA144bc14d70db9b42#code) | [View](https://sourcify.dev/server/repo-ui/84532/0x86be0245212EDc8CCf29acdA144bc14d70db9b42) |
| **MilestoneEscrow** | `0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316` | [View](https://sepolia.basescan.org/address/0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316#code) | [View](https://sourcify.dev/server/repo-ui/84532/0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316) |

---

## 🎯 What The Product Is

### The escrow is the product

Everything else is a module the parties choose per deal. The protocol does not decide:

- **which** yield provider funds are routed to,
- **who** arbitrates disputes,
- **what** counts as proof of delivery,
- **what** the yield split and fee model are.

Those are configuration choices locked in when the escrow is created.

### What is locked (trust-minimized)

- **Funds are non-custodial.** They live in the contract — not with us, not with the client, not with the freelancer.
- **Terms are enforced in code.** Neither party can move the money unilaterally. Release happens against proof; disputes resolve through the chosen arbitrator.
- **Principal is preserved.** Yield is generated on top; the principal is never at risk from the yield split or fee logic itself.

### The dynamic roles (per escrow)

| Role                    | What it decides                   | Chosen by                | In the demo                  |
| :---------------------- | :-------------------------------- | :----------------------- | :--------------------------- |
| **Investment provider** | Where idle funds sit (or none)    | Client at creation       | Aave V3 (default)            |
| **Arbitrator**          | Who resolves a frozen milestone   | Client at creation       | A single nominated wallet (default) |
| **Proof-of-delivery**   | What counts as "delivered"        | Milestone config         | SHA-256 hash + IPFS URI (default)   |
| **Yield split**         | How the yield is divided          | Both parties (negotiated)| 70/30 (default)              |
| **Protocol fee**        | What the protocol takes           | Integrating platform     | 0% (default)                 |

Today the demo ships with **one default implementation for each role**. The contract's structure already supports swapping them per escrow — `MilestoneEscrow` takes `_yieldStrategy` as a constructor-injected parameter at creation, not a protocol constant.

### The two contracts

**`EscrowWithYield` — single-release.** Client → freelancer, one duration, one release. Used for straightforward gigs and DAO treasury payouts.

**`MilestoneEscrow` — staged.** A project split into milestones, each with its own proof, revision lifecycle, review window, and release. Used for BIM, construction, and multi-stage design work.

### Yield split & fees (the defaults, not the constraints)

- **70%** of generated yield → freelancer (completion bonus)
- **30%** of generated yield → client (discount)
- **0%** protocol fee for direct escrows
- **Principal** → preserved 100%

If the client configures "no yield provider," the escrow runs principal-only. If an integrating platform opts into a fee, it comes from the yield only — never from principal. The split and fee models become fully configurable in Phase 3 (see roadmap).

### Dispute resolution (when a dispute arises)

Either party freezes a milestone. The **arbitrator chosen at escrow creation** decides. The arbitrator receives **10% of the yield only** — never principal. If the chosen arbitrator is a single wallet (as in the demo), that wallet is the sole decision-maker. This is an explicit, configured trust assumption, not a hidden one.

### Proof-of-Work & Revision Lifecycle (Milestone)

1. Freelancer submits a **SHA-256 hash** of the deliverable on-chain, plus an **IPFS URI** emitted in the event (the file itself never touches the chain).
2. The client has a **7-day review window**. After 7 days, the client can release. After 14 days, **anyone** can trigger auto-release.
3. The client may **request a revision** (up to 5 times). A pending revision **blocks both release paths**. The freelancer has **7 days** to submit the new revision; if missed, the client may **forfeit the revision** and the original submission becomes final.
4. Every submission and revision is recorded in the `WorkSubmitted` event for a complete audit trail.

---

## 🛠️ Technical Architecture

### **Smart Contracts (Solidity 0.8.28)**

- **Security:** OpenZeppelin `Ownable2Step`, `ReentrancyGuard`, `SafeERC20`.
- **Yield:** Supply/withdraw against the configured provider (Aave V3 in the demo).
- **Accounting:** Scaled aToken shares so multiple escrows share one provider position without corrupting yield math. A **final-milestone rounding sweep** prevents dust from being trapped in the contract.
- **State machine:** `Created` → `InProgress` → `Released` / `Refunded` / `Disputed`.
- **Bit-packed milestone flags:** `Released`, `Disputed`, `RevisionPending`, `RevisionExpired`.
- **Auto-Release:** Milestones auto-release 14 days after work submission if the client neither releases nor disputes.
- **Revision Guardrails:** A client-requested revision blocks the auto-release timer and requires an authorized resubmission.

### **Testing & Security**

- **46 automated tests passing:**
  - 21 tests for the single-release escrow.
  - 25 tests for the milestone escrow (partial releases, auto-release, disputes, hash submissions, revision lifecycles, forfeiture timeouts, `MAX_REVISIONS` cap, rounding sweep).
- **Static Analysis:** Slither — **0 findings** (OpenZeppelin and Mock contracts excluded).
- **Not yet audited.** See [Status & Limitations](#-status--limitations).
- **Audit Ready:** See [`AUDIT.md`](./AUDIT.md) for scope, trust assumptions, and invariants.

### **Frontend (Next.js 16 + Reown AppKit)**

- **Wallet Connection:** Reown AppKit (WalletConnect v2).
- **Network:** Base Sepolia Testnet (Chain ID 84532).
- **UI:** Dark-mode, enterprise-ready interface with dynamic toast notifications, loading skeletons, and copyable addresses.
- **State Management:** Auto-polls every 15 seconds and updates immediately after successful transactions.
- **Proof-of-Work:** Client-side SHA-256 hashing and Pinata IPFS upload integrated into the milestone card.
- **Revision UI:** File upload for first submission and revisions; `Request Revision` / `Forfeit Revision` actions for the client.

---

## 🚀 How to Run Locally

### Prerequisites

- Node.js v22.13.0+
- pnpm
- MetaMask (connected to Base Sepolia)

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/AbdElRahmanLotfy/freelance-escrow.git
cd freelance-escrow

# 2. Install backend dependencies
pnpm install

# 3. Install frontend dependencies
cd frontend
pnpm install
cd ..
```

### Environment Variables

**Root `.env`** — backend / deploy only:

```env
SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR_KEY
BASE_SEPOLIA_RPC_URL=https://base-sepolia.g.alchemy.com/v2/YOUR_KEY
ARBITRUM_RPC_URL=https://arb-sepolia.g.alchemy.com/v2/YOUR_KEY
SEPOLIA_PRIVATE_KEY=0xyour_private_key
ETHERSCAN_API_KEY=your_etherscan_key
ESCROW_ADDRESS=0x86be0245212EDc8CCf29acdA144bc14d70db9b42
MILESTONE_ESCROW_ADDRESS=0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316
MOCK_YIELD=0x0000000000000000000000000000000000000000
```

**`frontend/.env.local`** — client-side only:

```env
NEXT_PUBLIC_PROJECT_ID=your_reown_project_id
NEXT_PUBLIC_ESCROW_ADDRESS=0x86be0245212EDc8CCf29acdA144bc14d70db9b42
NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS=0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316
NEXT_PUBLIC_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e
NEXT_PUBLIC_CHAIN_ID=84532
NEXT_PUBLIC_PINATA_JWT=your_pinata_jwt
```

### Run the App

```bash
# 1. Compile contracts (use production profile for deployable bytecode)
pnpm hardhat build --build-profile production

# 2. Run tests (46 expected)
pnpm hardhat test

# 3. Start the frontend
cd frontend
pnpm dev
```

Open <http://localhost:3000>.

---

## 🗺️ Roadmap & Next Steps

### **Phase 1: Backend & Frontend MVP ✅ (Complete)**

- [x] Single-release escrow contract with configurable yield provider.
- [x] Milestone escrow contract with auto-release timelock.
- [x] 46 passing automated tests.
- [x] Slither static analysis (0 findings).
- [x] Dual-route frontend (Single & Milestone).
- [x] Live testnet deployment on Base Sepolia.

### **Phase 2: Enterprise Polish ✅ (Complete)**

- [x] **BIM Context:** `projectName` and `milestoneName` stored on-chain.
- [x] **Dynamic Project Name:** Client inputs the project name in the form.
- [x] **Proof of Work:** Freelancer submits SHA-256 hash + IPFS URI per milestone.
- [x] **Revision Lifecycle:** Client-requested revisions (max 5), 7-day response window, forfeiture on timeout.
- [x] **Pending-Revision Guardrails:** Blocks both release paths while a revision is outstanding.
- [x] **Rounding Sweep:** Final milestone sweeps remaining shares; no dust is trapped.
- [x] **Auto-Refresh:** UI updates after each transaction.
- [x] **License Hygiene:** `UNLICENSED` SPDX headers on the two core contracts; `NOTICE` file documents the split licensing.

### **Phase 3: Production & Security 📦 (Planned)**

- [ ] Independent third-party smart contract audit (CertiK / Trail of Bits).
- [ ] Base Mainnet deployment with per-escrow deposit caps.
- [ ] Legal review for global B2B / cross-border pilot launch.
- [ ] **Pluggable arbitrator modules:** Kleros, 2-of-3 multi-sig, staked-arbitrator DAO.
- [ ] **Pluggable yield providers:** Aave, Compound, Morpho, sDAI, or "none."
- [ ] **Configurable yield split:** `yieldSplitBps` at escrow creation (default 7000/3000).
- [ ] **Configurable arbitrator fee:** Set at escrow creation rather than protocol constant.
- [ ] **Configurable protocol fee:** A percentage of the yield split (default 0%) that flows to the protocol or an integrating platform's treasury. Never touches principal.

### **Phase 4: Physical Goods & Supply Chain 🌐 (Vision)**

- [ ] **`SupplyChainEscrow` Contract:** A separate, specialized escrow contract tailored for physical trade, retaining the Aave yield mechanism.
- [ ] **Pluggable Oracle Architecture:** Let users choose their preferred physical-to-digital verification method based on their workflow (e.g., direct API integrations with major logistics carriers like DHL/FedEx, custom IoT sensors, or manual multi-sig scans).
- [ ] **RFID & NFC Integration:** Support verifiable physical handover by cryptographically signing RFID tag IDs or shipping waybills.
- [ ] **"In-Transit" State:** Expand the state machine to track goods between origin and destination.
- [ ] **Partial Batch Releases:** Allow funds to unlock as individual pallets or containers arrive and pass inspection.
- [ ] **IoT Sensor Triggers:** Temperature or shock sensors automatically flag disputes or release funds if conditions are breached during transit.
- [ ] **Privacy-Preserving Logistics:** Zero-knowledge proofs to verify that goods arrived at agreed coordinates without exposing exact GPS routes or carrier data on-chain.

---

## 📊 Status & Limitations

**This is a testnet demo. Do not use with real funds.**

| Area                 | Status                                   | Mitigation / next step                       |
| :------------------- | :--------------------------------------- | :------------------------------------------- |
| Smart contract audit | Not audited                              | Independent audit before mainnet             |
| Arbitrator           | Single nominated wallet (demo default)   | Pluggable — Kleros, multi-sig, staked DAO    |
| Yield provider       | Aave V3 only (demo default)              | Pluggable — Compound, Morpho, sDAI, or none  |
| Yield split / fees   | Hardcoded 70/30 + 0% (pilot defaults)    | Configurable in Phase 3                      |
| Aave protocol risk   | Inherited                                | Insurance pool, provider diversification     |
| Stablecoin depeg     | Unmitigated                              | Multi-stablecoin support, risk disclosures   |
| Network              | Base Sepolia testnet                     | Base mainnet after audit, with caps          |
| Legal                | Not reviewed                             | Global counsel before pilot with real funds  |

---

## 🔭 Vision: Universal Escrow Infrastructure

Today the demo supports digital deliverables over Aave with a nominated arbitrator. The architecture is built so that **the escrow is constant and everything else is a choice**:

- **Yield provider:** Aave today. Compound, Morpho, sDAI, or none tomorrow.
- **Arbitrator:** Nominated wallet today. Kleros, multi-sig, staked DAO tomorrow.
- **Proof of delivery:** SHA-256 + IPFS today. RFID, NFC, carrier API, IoT sensor tomorrow.
- **Economics:** 70/30 and 0% today. Any split, any fee model, tomorrow.

By decoupling "proof of work" from the medium, the same escrow can secure a freelancer's CAD file and a manufacturer's shipping container. The mechanism is identical: funds locked, terms enforced in code, release against verifiable proof, principal preserved, yield generated while waiting.

To accommodate the diverse needs of physical supply chains, the future architecture will not force a single hardware standard. It will offer pluggable verification modules:

- A small business might use a QR-code based manual scan by the buyer and seller.
- A multinational corporation might connect their existing ERP / logistics API (e.g., SAP, DHL).
- A high-value shipment might use cryptographically signed IoT sensors with decentralized oracles.

Whether a client is paying a freelancer for a CAD file or a manufacturer for a shipping container of goods, the core trust mechanic remains the same: funds are locked in code and released by verifiable proof, not promises.

---

## 📄 License

This repository uses split licensing:

- **Core contracts** (`contracts/MilestoneEscrow.sol`, `contracts/EscrowWithYield.sol`): `UNLICENSED`. Source-available for evaluation, audit, and review only. Commercial deployment requires written permission. See [`NOTICE`](./NOTICE).
- **Frontend, tests, mocks, docs:** MIT License. See [`LICENSE-MIT`](./LICENSE-MIT).

For commercial integration, white-label deployment, or licensing inquiries, contact: abdelrahmannnn11@gmail.com.

---

## 📞 Contact

**Abdelrahman Lotfy** — Founder & Blockchain Developer

- **GitHub:** [@AbdElRahmanLotfy](https://github.com/AbdElRahmanLotfy)
- **LinkedIn:** [abdelrahmanlotfy](https://www.linkedin.com/in/abdelrahmanlotfy-a051bb174)
- **Email:** abdelrahmannnn11@gmail.com

---

**Built with ❤️ on Base Sepolia.**
