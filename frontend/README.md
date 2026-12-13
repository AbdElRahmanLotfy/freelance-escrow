# 🏗️ Decentralized Escrow Protocol

**A non-custodial, yield-bearing escrow primitive for B2B and freelance payments.**

> The escrow is the product. Yield, dispute resolution, fees, and proof-of-delivery are pluggable modules the parties select per deal — not features the protocol imposes.

---

## 📍 Current Checkpoint

Two contracts deployed and verified on **Base Sepolia**. 46 passing tests. This is a working demo, not a production system — see [Status & Limitations](#-status--limitations).

### **Live Links**

- **Live Demo:** [https://freelance-escrow-rose.vercel.app](https://freelance-escrow-rose.vercel.app)
- **Single Escrow UI:** `/`
- **Milestone Escrow UI:** `/milestones`

### **Deployed Contracts (Base Sepolia)**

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

- **Funds are non-custodial.** They live in the contract, not with us, not with the client, not with the freelancer.
- **Terms are enforced in code.** Neither party can move the money unilaterally. Release happens against proof; disputes resolve through the chosen arbitrator.
- **Principal is preserved.** Yield is generated on top; the principal is never at risk from the yield split or fee logic itself.

### The dynamic roles (per escrow)

| Role                    | What it decides                 | Chosen by                 | In the demo                         |
| ----------------------- | ------------------------------- | ------------------------- | ----------------------------------- |
| **Investment provider** | Where idle funds sit (or none)  | Client at creation        | Aave V3 (default)                   |
| **Arbitrator**          | Who resolves a frozen milestone | Client at creation        | A single nominated wallet (default) |
| **Proof-of-delivery**   | What counts as "delivered"      | Milestone config          | SHA-256 hash + IPFS URI (default)   |
| **Yield split**         | How the yield is divided        | Both parties (negotiated) | 70/30 (default)                     |
| **Protocol fee**        | What the protocol takes         | Integrating platform      | 0% (default)                        |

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

---

## 🛠️ Technical Architecture

### **Smart Contracts (Solidity 0.8.28)**

- **Security:** OpenZeppelin `Ownable2Step`, `ReentrancyGuard`, `SafeERC20`.
- **Yield:** Supply/withdraw against the configured provider (Aave V3 in the demo).
- **Accounting:** Scaled aToken shares so multiple escrows share one provider position without corrupting yield math. Final-milestone rounding sweep prevents dust from being trapped.
- **State machine:** `Created` → `InProgress` → `Released` / `Refunded` / `Disputed`.
- **Revision lifecycle (milestone):** Client can request up to 5 revisions. Freelancer has a 7-day window per request. If missed, the client can forfeit the revision and the original submission becomes final.
- **Time windows (milestone):** 7-day client review before release, 14-day permissionless auto-release. A pending revision blocks both.

### **Testing & Security**

- **46 automated tests** — 21 single-release, 25 milestone (partial releases, auto-release, disputes, hash submissions, revision lifecycles, forfeiture timeouts, rounding sweeps).
- **Slither:** 0 findings (OpenZeppelin and mocks excluded).
- **Not yet audited.** See [Status & Limitations](#-status--limitations).

### **Frontend (Next.js 16 + Reown AppKit)**

- Wallet connection via Reown AppKit (WalletConnect v2).
- Base Sepolia (Chain ID 84532).
- Client-side SHA-256 + Pinata IPFS for proof-of-work submission.
- Polling + post-tx refresh.

---

## 🚀 How to Run Locally

### Prerequisites

- Node.js v22.13.0+
- pnpm
- MetaMask on Base Sepolia

### Installation

```bash
git clone https://github.com/AbdElRahmanLotfy/freelance-escrow.git
cd freelance-escrow
pnpm install
cd frontend && pnpm install && cd ..
```
