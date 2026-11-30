# 🏗️ Decentralized Escrow Protocol

**A non-custodial, yield-bearing escrow solution for the next generation of B2B and freelance payments.**

---

## 📍 Current Checkpoint (MVP)

We have completed the core MVP and deployed two distinct, battle-tested smart contracts on the **Base Sepolia Testnet**. The platform is live and functional, demonstrating the mechanics of trustless payments and real DeFi yield generation.

### **Live Links**

- **Live Demo:** [https://freelance-escrow-rose.vercel.app](https://freelance-escrow-rose.vercel.app)
- **Single Escrow UI:** `/` (For freelance/DAO payments)
- **Milestone Escrow UI:** `/milestones` (For BIM/Construction workflows)

### **Deployed Smart Contracts (Base Sepolia)**

| Contract            | Address                                      | BaseScan                                                                                     | Sourcify                                                                                     |
| :------------------ | :------------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **EscrowWithYield** | `0x86be0245212EDc8CCf29acdA144bc14d70db9b42` | [View](https://sepolia.basescan.org/address/0x86be0245212EDc8CCf29acdA144bc14d70db9b42#code) | [View](https://sourcify.dev/server/repo-ui/84532/0x86be0245212EDc8CCf29acdA144bc14d70db9b42) |
| **MilestoneEscrow** | `0x8F161EcE1E273c47327F24C618B0651f2a0de29c` | [View](https://sepolia.basescan.org/address/0x8F161EcE1E273c47327F24C618B0651f2a0de29c#code) | [View](https://sourcify.dev/server/repo-ui/84532/0x8F161EcE1E273c47327F24C618B0651f2a0de29c) |

---

## 🎯 What The Product Does

### 1. Trustless Payment Guarantee

The core product is a **non-custodial smart contract escrow**. Funds are locked in code, not with a company. The contract enforces the exact terms of the agreement. Neither the client nor the freelancer can unilaterally move the money; only the smart contract can.

### 2. Dynamic Yield (The Add-on)

Instead of leaving project funds idle, the escrow automatically routes them to **Aave V3**, a trusted DeFi lending protocol. While the project is being delivered, the locked funds generate yield.

- **70% of the yield** goes to the freelancer as a completion bonus.
- **30% of the yield** goes back to the client as a discount.
- _Principal is always 100% preserved._

### 3. Milestone Workflows (For BIM & Construction)

We have built a second, specialized contract for complex projects. The `MilestoneEscrow` allows a project to be split into multiple stages (e.g., Concept Design, Detailed Design, LOD400). Each stage has its own:

- **Name** (e.g., "Concept Design").
- **Amount** (e.g., 30 USDC).
- **Work Submission** (by contractor).
- **Release** (by client).
- **Dispute** (by either party).

---

## 🛠️ Technical Architecture

### **Smart Contracts (Solidity 0.8.28)**

- **Security:** Built with OpenZeppelin `Ownable2Step`, `ReentrancyGuard`, and `SafeERC20`.
- **Yield Integration:** Uses Aave V3 `supply` and `withdraw` functions.
- **Accounting:** Tracks **Scaled aToken Shares** to ensure multiple escrows can safely share a single Aave position without corrupting the yield math.
- **State Machine:** `Created` → `InProgress` → `Released` / `Refunded` / `Disputed`.
- **Auto-Release:** Milestones automatically release to the contractor 14 days after work submission if the client does not approve or dispute.

### **Testing & Security**

- **30 Automated Tests Passing:**
  - 21 tests for the single-release escrow.
  - 9 tests for the milestone escrow (covering partial releases, auto-release, and disputes).
- **Static Analysis:** Slither run with **0 findings** (OpenZeppelin and Mock contracts excluded).
- **Audit Ready:** See [`AUDIT.md`](./AUDIT.md) for scope, trust assumptions, and invariants.

### **Frontend (Next.js 16 + Reown AppKit)**

- **Wallet Connection:** Reown AppKit (WalletConnect v2).
- **Network:** Base Sepolia Testnet (Chain ID 84532).
- **UI:** Dark-mode, enterprise-ready interface with dynamic toast notifications, loading skeletons, and copyable addresses.
- **State Management:** Auto-polls every 15 seconds and updates immediately after successful transactions.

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

**Root `.env`:**

```env
SEPOLIA_RPC_URL=https://eth-sepolia.g.alchemy.com/v2/YOUR_KEY
BASE_SEPOLIA_RPC_URL=https://base-sepolia.g.alchemy.com/v2/YOUR_KEY
SEPOLIA_PRIVATE_KEY=0xyour_private_key
ETHERSCAN_API_KEY=your_etherscan_key
ESCROW_ADDRESS=0x86be0245212EDc8CCf29acdA144bc14d70db9b42
MILESTONE_ESCROW_ADDRESS=0x8F161EcE1E273c47327F24C618B0651f2a0de29c
```

**Frontend `.env.local`:**

```env
NEXT_PUBLIC_PROJECT_ID=your_walletconnect_project_id
NEXT_PUBLIC_ESCROW_ADDRESS=0x86be0245212EDc8CCf29acdA144bc14d70db9b42
NEXT_PUBLIC_MILESTONE_ESCROW_ADDRESS=0x8F161EcE1E273c47327F24C618B0651f2a0de29c
NEXT_PUBLIC_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e
NEXT_PUBLIC_CHAIN_ID=84532
```

### Run the App

```bash
# 1. Compile contracts
pnpm hardhat compile

# 2. Run tests
pnpm hardhat test

# 3. Start the frontend
cd frontend
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## 🗺️ Roadmap & Next Steps

### **Phase 1: Backend & Frontend MVP ✅ (Complete)**

- [x] Single-release escrow contract with Aave V3 yield.
- [x] Milestone escrow contract with auto-release timelock.
- [x] 30 passing automated tests.
- [x] Slither static analysis (0 findings).
- [x] Dual-route frontend (Single & Milestone).
- [x] Live testnet deployment on Base Sepolia.

### **Phase 2: Enterprise Polish 🚧 (In Progress)**

- [x] **BIM Context:** Added `projectName` and `milestoneName` to the Milestone contract.
- [ ] **Dynamic Project Name:** Allow the client to input the project name in the form.
- [ ] **Proof of Work:** Allow freelancers to submit an IPFS hash of the deliverable to the contract.
- [ ] **Auto-Refresh:** Ensure the UI updates immediately without a manual refresh.

### **Phase 3: Production & Security 📦 (Planned)**

- [ ] Independent third-party smart contract audit (CertiK / Trail of Bits).
- [ ] Base Mainnet deployment with capped limits.
- [ ] Legal review for MENA/BIM pilot launch.
- [ ] Kleros integration for decentralized arbitration.

---

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

---

## 📞 Contact

**Abdelrahman Lotfy** — Founder & Blockchain Developer

- **GitHub:** [@AbdElRahmanLotfy](https://github.com/AbdElRahmanLotfy)
- **LinkedIn:** [abdelrahmanlotfy](https://www.linkedin.com/in/abdelrahmanlotfy-a051bb174)
- **Email:** abdelrahmannnn11@gmail.com

---

**Built with ❤️ on Base Sepolia.**
