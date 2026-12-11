# 🏗️ Decentralized Escrow Protocol

**A non-custodial, yield-bearing escrow solution for the next generation of B2B and freelance payments.**

---

## 📍 Current Checkpoint (MVP + Enterprise Polish)

We have completed the core MVP and the Enterprise Polish phase. We now have two distinct, battle-tested smart contracts deployed on the **Base Sepolia Testnet**. The platform is live and functional, demonstrating the mechanics of trustless payments, real DeFi yield generation, and cryptographically verifiable deliverables.

### **Live Links**

- **Live Demo:** [https://freelance-escrow-rose.vercel.app](https://freelance-escrow-rose.vercel.app)
- **Single Escrow UI:** `/` (For freelance/DAO payments)
- **Milestone Escrow UI:** `/milestones` (For BIM/Construction workflows)

### **Deployed Smart Contracts (Base Sepolia)**

| Contract            | Address                                      | BaseScan                                                                                     | Sourcify                                                                                     |
| :------------------ | :------------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **EscrowWithYield** | `0x86be0245212EDc8CCf29acdA144bc14d70db9b42` | [View](https://sepolia.basescan.org/address/0x86be0245212EDc8CCf29acdA144bc14d70db9b42#code) | [View](https://sourcify.dev/server/repo-ui/84532/0x86be0245212EDc8CCf29acdA144bc14d70db9b42) |
| **MilestoneEscrow** | `0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316` | [View](https://sepolia.basescan.org/address/0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316#code) | [View](https://sourcify.dev/server/repo-ui/84532/0xf26FE7D34b56F09c0dBC051cB4a44aEB75867316) |

---

## 🎯 What The Product Does

### 1. Trustless Payment Guarantee

The core product is a **non-custodial smart contract escrow**. Funds are locked in code, not with a company. The contract enforces the exact terms of the agreement. Neither the client nor the freelancer can unilaterally move the money; only the smart contract can.

### 2. Dynamic Yield (The Add-on)

Instead of leaving project funds idle, the escrow automatically routes them to **Aave V3**, a trusted DeFi lending protocol. While the project is being delivered, the locked funds generate yield.

- **70% of the yield** goes to the freelancer as a completion bonus.
- **30% of the yield** goes back to the client as a discount.
- _Principal is always 100% preserved._

### 3. Milestone Workflows with Proof-of-Work (For BIM & Construction)

We have built a second, specialized contract for complex projects. The `MilestoneEscrow` allows a project to be split into multiple stages (e.g., Concept Design, Detailed Design, LOD400). Each stage has its own:

- **Name** (e.g., "Concept Design").
- **Amount** (e.g., 30 USDC).
- **Cryptographic Proof-of-Work**: Freelancers submit a SHA-256 hash of their deliverable (e.g., an IFC file) on-chain, while the file is pinned to IPFS.
- **Revision Lifecycle**: The client can request revisions (up to 5 times). The freelancer has a 7-day window to submit a new revision before the client can "forfeit" the revision and trigger the standard release.
- **Release** (by client after 7 days) or **Auto-Release** (permissionless after 14 days).

---

## 🛠️ Technical Architecture

### **Smart Contracts (Solidity 0.8.28)**

- **Security:** Built with OpenZeppelin `Ownable2Step`, `ReentrancyGuard`, and `SafeERC20`.
- **Yield Integration:** Uses Aave V3 `supply` and `withdraw` functions.
- **Accounting:** Tracks **Scaled aToken Shares** to ensure multiple escrows can safely share a single Aave position without corrupting the yield math. Includes a final-milestone rounding sweep to prevent dust from being trapped in the contract.
- **State Machine:** `Created` → `InProgress` → `Released` / `Refunded` / `Disputed`.
- **Auto-Release:** Milestones automatically release to the contractor 14 days after work submission if the client does not approve or dispute.
- **Revision Guardrails:** A client-requested revision blocks the auto-release timer, protecting the client from paying for an outdated submission while the freelancer is working on an update.

### **Testing & Security**

- **46 Automated Tests Passing:**
  - 21 tests for the single-release escrow.
  - 25 tests for the milestone escrow (covering partial releases, auto-release, disputes, hash submissions, revision lifecycles, forfeiture timeouts, and rounding sweeps).
- **Static Analysis:** Slither run with **0 findings** (OpenZeppelin and Mock contracts excluded).
- **Audit Ready:** See [`AUDIT.md`](./AUDIT.md) for scope, trust assumptions, and invariants.

### **Frontend (Next.js 16 + Reown AppKit)**

- **Wallet Connection:** Reown AppKit (WalletConnect v2).
- **Network:** Base Sepolia Testnet (Chain ID 84532).
- **UI:** Dark-mode, enterprise-ready interface with dynamic toast notifications, loading skeletons, and copyable addresses.
- **State Management:** Auto-polls every 15 seconds and updates immediately after successful transactions.
- **File Uploads:** Client-side SHA-256 hashing and Pinata IPFS integration (see [`docs/pow-frontend.md`](./docs/pow-frontend.md) for integration details).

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
