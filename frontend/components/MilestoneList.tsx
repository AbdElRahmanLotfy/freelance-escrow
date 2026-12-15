"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useAppKitAccount, useAppKitProvider } from "@reown/appkit/react";
import { Contract } from "ethers";
import { getBrowserProvider } from "@/lib/contract";
import { MILESTONE_ESCROW_ADDRESS } from "@/lib/constants";
import MilestoneEscrowABI from "@/abi/MilestoneEscrow.json";
import MilestoneCard from "./MilestoneCard";
import EscrowSkeleton from "./EscrowSkeleton";

interface Milestone {
  name: string;
  amount: bigint;
  flags: number;
  workRevision: bigint;
  workHash: string;
  workSubmittedAt: bigint;
  revisionDeadline: bigint;
}

interface MilestoneEscrowData {
  id: number;
  projectName: string;
  client: string;
  freelancer: string;
  arbitrator: string;
  totalAmount: bigint;
  state: number;
  yieldActive: boolean;
  milestones: Milestone[];
}

export default function MilestoneList() {
  const { address, isConnected } = useAppKitAccount();
  const { walletProvider } = useAppKitProvider("eip155");
  const [escrows, setEscrows] = useState<MilestoneEscrowData[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const isFetching = useRef(false);

  const fetchEscrows = useCallback(async () => {
    if (!isConnected || !walletProvider || !address || isFetching.current)
      return;
    isFetching.current = true;

    try {
      setLoading(true);
      const provider = getBrowserProvider(walletProvider);
      const escrow = new Contract(
        MILESTONE_ESCROW_ADDRESS,
        MilestoneEscrowABI.abi,
        provider,
      );
      const counter = await escrow.getEscrowCount();
      const userEscrows: MilestoneEscrowData[] = [];

      for (let i = 0; i < Number(counter); i++) {
        const details = await escrow.getEscrow(i);
        const client = details.client as string;
        const freelancer = details.freelancer as string;

        if (
          client.toLowerCase() === address.toLowerCase() ||
          freelancer.toLowerCase() === address.toLowerCase()
        ) {
          userEscrows.push({
            id: i,
            projectName: details.projectName as string,
            client,
            freelancer,
            arbitrator: details.arbitrator as string,
            totalAmount: details.totalAmount as bigint,
            state: Number(details.state),
            yieldActive: details.yieldActive as boolean,
            milestones: details.milestones as Milestone[],
          });
        }
      }

      setEscrows(userEscrows.reverse());
    } catch (error) {
      console.error("Failed to fetch milestone escrows:", error);
    } finally {
      isFetching.current = false;
      setLoading(false);
    }
  }, [isConnected, walletProvider, address]);

  useEffect(() => {
    if (!isConnected) return;

    const timeout = setTimeout(() => {
      fetchEscrows();
    }, 0);

    const interval = setInterval(fetchEscrows, 15000);

    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [isConnected, fetchEscrows]);

  const handleRefresh = () => {
    fetchEscrows();
    setRefreshKey((prev) => prev + 1);
  };

  if (!isConnected) {
    return (
      <div className="bg-gray-900 border border-gray-800 rounded-xl shadow-lg p-8 text-center text-gray-400">
        Connect your wallet to view milestone escrows
      </div>
    );
  }

  if (loading && escrows.length === 0) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {[1, 2].map((i) => (
          <EscrowSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (escrows.length === 0) {
    return (
      <div className="bg-gray-900 border border-gray-800 rounded-xl shadow-lg p-12 text-center">
        <div className="text-6xl mb-4">🏗️</div>
        <h3 className="text-xl font-semibold text-white mb-2">
          No milestone escrows yet
        </h3>
        <p className="text-gray-400 mb-6">
          Create your first milestone escrow to manage a multi-stage project.
        </p>
        <a
          href="#create"
          className="inline-block px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
        >
          Create Milestone Escrow
        </a>
      </div>
    );
  }

  return (
    <div key={refreshKey} className="grid gap-4 md:grid-cols-2">
      {escrows.map((e) => (
        <MilestoneCard key={e.id} {...e} onRefresh={handleRefresh} />
      ))}
    </div>
  );
}
