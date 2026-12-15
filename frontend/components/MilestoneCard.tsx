"use client";

import { useState, useEffect } from "react";
import { useAppKitAccount, useAppKitProvider } from "@reown/appkit/react";
import { Contract, MaxUint256 } from "ethers";
import toast from "react-hot-toast";
import { getBrowserProvider } from "@/lib/contract";
import { MILESTONE_ESCROW_ADDRESS, USDC_ADDRESS } from "@/lib/constants";
import { formatUSDC } from "@/lib/format";
import AddressDisplay from "./AddressDisplay";
import MilestoneEscrowABI from "@/abi/MilestoneEscrow.json";

const ERC20_ABI = [
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
];

interface Milestone {
  name: string;
  amount: bigint;
  flags: number; // Bit-packed: 1=Released, 2=Disputed, 4=RevisionPending, 8=RevisionExpired
  workRevision: bigint;
  workHash: string;
  workSubmittedAt: bigint;
  revisionDeadline: bigint;
}

interface MilestoneCardProps {
  id: number;
  projectName: string;
  client: string;
  freelancer: string;
  arbitrator: string;
  totalAmount: bigint;
  state: number;
  yieldActive: boolean;
  milestones: Milestone[];
  onRefresh: () => void;
}

interface EthersError {
  reason?: string;
  shortMessage?: string;
  message?: string;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const ethersError = error as Error & EthersError;
    return (
      ethersError.reason ||
      ethersError.shortMessage ||
      ethersError.message ||
      "Transaction failed"
    );
  }
  if (error && typeof error === "object") {
    const ethersError = error as EthersError;
    return (
      ethersError.reason ||
      ethersError.shortMessage ||
      ethersError.message ||
      "Transaction failed"
    );
  }
  return "Transaction failed";
}

// Bitflag helpers matching the contract
const F_RELEASED = 1;
const F_DISPUTED = 2;
const F_REVISION_PENDING = 4;
const F_REVISION_EXPIRED = 8;
const isReleased = (m: Milestone) => (Number(m.flags) & F_RELEASED) !== 0;
const isDisputed = (m: Milestone) => (Number(m.flags) & F_DISPUTED) !== 0;
const isPending = (m: Milestone) =>
  (Number(m.flags) & F_REVISION_PENDING) !== 0;
const isExpired = (m: Milestone) =>
  (Number(m.flags) & F_REVISION_EXPIRED) !== 0;

// SHA-256 hashing in the browser
async function sha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  const bytes = new Uint8Array(hashBuf);
  return (
    "0x" +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

// Pin to IPFS via Pinata
async function pinToIPFS(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("pinataMetadata", JSON.stringify({ name: file.name }));
  const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.NEXT_PUBLIC_PINATA_JWT}` },
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`IPFS upload failed: ${errText}`);
  }
  const { IpfsHash } = await res.json();
  return `ipfs://${IpfsHash}`;
}

export default function MilestoneCard({
  id,
  projectName,
  client,
  freelancer,
  arbitrator,
  totalAmount,
  state,
  yieldActive,
  milestones,
  onRefresh,
}: MilestoneCardProps) {
  const { address } = useAppKitAccount();
  const { walletProvider } = useAppKitProvider("eip155");
  const [loading, setLoading] = useState(false);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [allowance, setAllowance] = useState<bigint>(0n);
  const [usdcBalance, setUsdcBalance] = useState<bigint>(0n);
  const [selectedFiles, setSelectedFiles] = useState<{
    [index: number]: File | null;
  }>({});

  const isClient = address?.toLowerCase() === client.toLowerCase();
  const isFreelancer = address?.toLowerCase() === freelancer.toLowerCase();
  const isArbitrator = address?.toLowerCase() === arbitrator.toLowerCase();

  useEffect(() => {
    async function fetchAllowance() {
      if (!walletProvider || !address || state !== 0) return;
      try {
        const provider = getBrowserProvider(walletProvider);
        const usdc = new Contract(USDC_ADDRESS, ERC20_ABI, provider);
        const [allow, bal] = await Promise.all([
          usdc.allowance(address, MILESTONE_ESCROW_ADDRESS),
          usdc.balanceOf(address),
        ]);
        setAllowance(allow);
        setUsdcBalance(bal);
      } catch (err) {
        console.error("Failed to fetch allowance:", err);
      }
    }
    fetchAllowance();
  }, [walletProvider, address, state]);

  async function getSigner() {
    if (!walletProvider) throw new Error("Wallet not connected");
    const provider = getBrowserProvider(walletProvider);
    return await provider.getSigner();
  }

  async function handleApprove() {
    if (!walletProvider) return;
    const toastId = toast.loading("Approving USDC...");
    try {
      setLoading(true);
      setLoadingAction("approve");
      const signer = await getSigner();
      const usdc = new Contract(USDC_ADDRESS, ERC20_ABI, signer);
      const tx = await usdc.approve(MILESTONE_ESCROW_ADDRESS, MaxUint256);
      await tx.wait();
      const newAllowance = await usdc.allowance(
        address,
        MILESTONE_ESCROW_ADDRESS,
      );
      setAllowance(newAllowance);
      toast.success("USDC approved!", { id: toastId });
    } catch (error: unknown) {
      console.error("Approval failed:", error);
      toast.error(getErrorMessage(error), { id: toastId });
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  }

  async function handleFund() {
    if (!walletProvider) return;
    const toastId = toast.loading("Funding milestone escrow...");
    try {
      setLoading(true);
      setLoadingAction("fund");
      const signer = await getSigner();
      const escrow = new Contract(
        MILESTONE_ESCROW_ADDRESS,
        MilestoneEscrowABI.abi,
        signer,
      );
      const tx = await escrow.fundEscrow(id, totalAmount);
      await tx.wait();
      toast.success(`Escrow funded!`, { id: toastId });
      onRefresh();
    } catch (error: unknown) {
      console.error("Fund failed:", error);
      toast.error(getErrorMessage(error), { id: toastId });
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  }

  async function executeAction(action: string, milestoneIndex: number) {
    if (!walletProvider) return;
    const toastId = toast.loading("Processing transaction...");
    try {
      setLoading(true);
      setLoadingAction(action);
      const signer = await getSigner();
      const escrow = new Contract(
        MILESTONE_ESCROW_ADDRESS,
        MilestoneEscrowABI.abi,
        signer,
      );

      let tx;
      let successMessage = "Transaction successful!";

      switch (action) {
        case "submitWork": {
          const file = selectedFiles[milestoneIndex];
          if (!file) {
            throw new Error("Please select a file to submit");
          }
          toast.loading("Hashing and uploading to IPFS...", { id: toastId });
          const hash = await sha256Hex(file);
          const uri = await pinToIPFS(file);
          tx = await escrow.submitMilestone(id, milestoneIndex, hash, uri);
          successMessage = "Work submitted!";
          break;
        }
        case "requestRevision":
          tx = await escrow.requestRevision(id, milestoneIndex);
          successMessage = "Revision requested!";
          break;
        case "forfeitRevision":
          tx = await escrow.forfeitRevision(id, milestoneIndex);
          successMessage = "Revision forfeited!";
          break;
        case "release":
          tx = await escrow.releaseMilestone(id, milestoneIndex);
          successMessage = "Milestone released!";
          break;
        case "autoRelease":
          tx = await escrow.autoReleaseMilestone(id, milestoneIndex);
          successMessage = "Auto-release successful!";
          break;
        case "dispute":
          tx = await escrow.raiseDispute(id, milestoneIndex);
          successMessage = "Dispute raised for milestone!";
          break;
        case "resolveForFreelancer":
          tx = await escrow.resolveDispute(id, milestoneIndex, freelancer);
          successMessage = "Dispute resolved for freelancer!";
          break;
        case "resolveForClient":
          tx = await escrow.resolveDispute(id, milestoneIndex, client);
          successMessage = "Dispute resolved for client!";
          break;
        default:
          throw new Error(`Unknown action: ${action}`);
      }

      if (tx) {
        await tx.wait();
        toast.success(successMessage, { id: toastId });
        onRefresh();
      }
    } catch (error: unknown) {
      console.error("Transaction failed:", error);
      toast.error(getErrorMessage(error), { id: toastId });
    } finally {
      setLoading(false);
      setLoadingAction(null);
    }
  }

  const canFund = isClient && state === 0;
  const hasEnoughAllowance = allowance >= totalAmount;
  const isActive = state === 1;
  const isAllReleased = state === 2;

  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl shadow-lg p-6">
      {/* Header */}
      <div className="flex justify-between items-start mb-4">
        <div>
          <h3 className="text-lg font-semibold text-white">
            {projectName || `Milestone Escrow #${id}`}
          </h3>
          <span
            className={`inline-block mt-1 px-3 py-1 rounded-full text-xs font-medium ${
              isAllReleased
                ? "bg-green-950/50 text-green-300"
                : isActive
                  ? "bg-blue-950/50 text-blue-300"
                  : "bg-yellow-950/50 text-yellow-300"
            }`}
          >
            {isAllReleased ? "Released" : isActive ? "In Progress" : "Created"}
          </span>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold text-white">
            {formatUSDC(totalAmount)}
          </p>
          <p className="text-xs text-gray-400">Total USDC</p>
        </div>
      </div>

      {/* Parties */}
      <div className="space-y-1 mb-4 text-sm">
        <p>
          <span className="text-gray-400">Client:</span>{" "}
          <AddressDisplay address={client} isYou={isClient} />
        </p>
        <p>
          <span className="text-gray-400">Contractor:</span>{" "}
          <AddressDisplay address={freelancer} isYou={isFreelancer} />
        </p>
        <p>
          <span className="text-gray-400">Arbitrator:</span>{" "}
          <AddressDisplay address={arbitrator} isYou={isArbitrator} />
        </p>
      </div>

      {/* Yield Info */}
      {yieldActive && (
        <div className="bg-green-950/40 border border-green-900/50 rounded-lg p-3 mb-4">
          <p className="text-xs text-green-300">🌱 Earning yield via Aave V3</p>
        </div>
      )}

      {/* Milestones List */}
      <div className="space-y-3 mb-4">
        {milestones.map((m, i) => {
          const released = isReleased(m);
          const disputed = isDisputed(m);
          const pending = isPending(m);
          const expired = isExpired(m);
          const hasSubmission = Number(m.workRevision) > 0;

          const canSubmitFirst =
            isFreelancer &&
            isActive &&
            !released &&
            !disputed &&
            !hasSubmission &&
            !expired;
          const canSubmitRevision =
            isFreelancer && isActive && !released && !disputed && pending;
          const canRelease =
            isClient &&
            isActive &&
            !released &&
            !disputed &&
            hasSubmission &&
            !pending;
          const canRequestRevision =
            isClient &&
            isActive &&
            !released &&
            !disputed &&
            hasSubmission &&
            !pending;
          const canForfeitRevision = isClient && isActive && pending;
          // FIX: Dispute only allowed if work was submitted
          const canDispute =
            (isClient || isFreelancer) &&
            isActive &&
            !released &&
            !disputed &&
            hasSubmission;
          const canResolve = isArbitrator && disputed;

          return (
            <div
              key={i}
              className="bg-gray-950/50 border border-gray-800 rounded-lg p-3"
            >
              <div className="flex justify-between items-center mb-2">
                <span className="text-sm font-medium text-white">
                  {m.name || `Milestone ${i + 1}`}
                </span>
                <span className="text-sm font-mono text-blue-300">
                  {formatUSDC(m.amount)} USDC
                </span>
              </div>

              <div className="text-xs text-gray-400 mb-2 space-y-1">
                <p>
                  Status:{" "}
                  {released
                    ? "✅ Released"
                    : disputed
                      ? "⚠️ Disputed"
                      : pending
                        ? "🔄 Revision Pending"
                        : hasSubmission
                          ? "⏳ In Review (Rev " + m.workRevision + ")"
                          : "⏸️ Pending"}
                </p>
                {hasSubmission && (
                  <p className="truncate">
                    Hash:{" "}
                    <span className="text-gray-500 font-mono text-xs">
                      {m.workHash}
                    </span>
                  </p>
                )}
              </div>

              {/* File upload for freelancer */}
              {(canSubmitFirst || canSubmitRevision) && (
                <div className="mb-2">
                  <input
                    type="file"
                    onChange={(e) =>
                      setSelectedFiles((prev) => ({
                        ...prev,
                        [i]: e.target.files?.[0] || null,
                      }))
                    }
                    className="text-xs text-gray-300 file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:bg-gray-700 file:text-white hover:file:bg-gray-600"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {canSubmitFirst && (
                  <button
                    onClick={() => executeAction("submitWork", i)}
                    disabled={loading || !selectedFiles[i]}
                    className="px-3 py-1 text-xs bg-yellow-600 text-white rounded hover:bg-yellow-700 disabled:opacity-50"
                  >
                    {loadingAction === "submitWork"
                      ? "Submitting..."
                      : "Submit Work"}
                  </button>
                )}
                {canSubmitRevision && (
                  <button
                    onClick={() => executeAction("submitWork", i)}
                    disabled={loading || !selectedFiles[i]}
                    className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                  >
                    {loadingAction === "submitWork"
                      ? "Submitting..."
                      : "Submit Revision"}
                  </button>
                )}
                {canRelease && (
                  <button
                    onClick={() => executeAction("release", i)}
                    disabled={loading}
                    className="px-3 py-1 text-xs bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
                  >
                    Release
                  </button>
                )}
                {canRequestRevision && (
                  <button
                    onClick={() => executeAction("requestRevision", i)}
                    disabled={loading}
                    className="px-3 py-1 text-xs bg-purple-600 text-white rounded hover:bg-purple-700 disabled:opacity-50"
                  >
                    Request Revision
                  </button>
                )}
                {canForfeitRevision && (
                  <button
                    onClick={() => executeAction("forfeitRevision", i)}
                    disabled={loading}
                    className="px-3 py-1 text-xs bg-orange-600 text-white rounded hover:bg-orange-700 disabled:opacity-50"
                  >
                    Forfeit Revision
                  </button>
                )}
                {canDispute && (
                  <button
                    onClick={() => executeAction("dispute", i)}
                    disabled={loading}
                    className="px-3 py-1 text-xs bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
                  >
                    Raise Dispute
                  </button>
                )}
                {canResolve && (
                  <>
                    <button
                      onClick={() => executeAction("resolveForFreelancer", i)}
                      disabled={loading}
                      className="px-3 py-1 text-xs bg-green-700 text-white rounded hover:bg-green-800 disabled:opacity-50"
                    >
                      Resolve for Contractor
                    </button>
                    <button
                      onClick={() => executeAction("resolveForClient", i)}
                      disabled={loading}
                      className="px-3 py-1 text-xs bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50"
                    >
                      Resolve for Client
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Fund Section */}
      {canFund && (
        <div className="border-t border-gray-800 pt-4 space-y-3">
          <p className="text-sm text-gray-300">
            Total required:{" "}
            <span className="font-mono text-white">
              {formatUSDC(totalAmount)} USDC
            </span>
          </p>
          <p className="text-xs text-gray-500">
            Balance: {formatUSDC(usdcBalance)} USDC
          </p>
          {!hasEnoughAllowance ? (
            <button
              onClick={handleApprove}
              disabled={loading}
              className="w-full py-2 bg-yellow-600 text-white text-sm rounded-lg hover:bg-yellow-700 disabled:opacity-50"
            >
              {loadingAction === "approve" ? "Approving..." : "Approve USDC"}
            </button>
          ) : (
            <button
              onClick={handleFund}
              disabled={loading}
              className="w-full py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {loadingAction === "fund"
                ? "Funding..."
                : `Fund Escrow (${formatUSDC(totalAmount)} USDC)`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
