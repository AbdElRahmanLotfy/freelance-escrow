import { describe, it } from "node:test";
import assert from "node:assert/strict";
import hre from "hardhat";
import { getAddress, parseUnits, keccak256, toHex, type Address } from "viem";

interface Milestone {
  name: string;
  amount: bigint;
  flags: number;
  workRevision: bigint;
  workHash: `0x${string}`;
  workSubmittedAt: bigint;
  revisionDeadline: bigint;
}

interface EscrowDetails {
  projectName: string;
  client: Address;
  freelancer: Address;
  arbitrator: Address;
  yieldStrategy: Address;
  totalAmount: bigint;
  state: number;
  yieldActive: boolean;
  scaledATokenShares: bigint;
  milestones: Milestone[];
}

const USDC = (amount: string) => parseUnits(amount, 6);
const DAY = 24n * 60n * 60n;
const SEVEN_DAYS = 7n * DAY;
const FOURTEEN_DAYS = 14n * DAY;

// Deterministic test hashes.
const HASH_1 = keccak256(toHex("deliverable-rev-1"));
const HASH_2 = keccak256(toHex("deliverable-rev-2"));
const HASH_3 = keccak256(toHex("deliverable-rev-3"));
const HASH_4 = keccak256(toHex("deliverable-rev-4"));
const HASH_5 = keccak256(toHex("deliverable-rev-5"));
const ZERO_HASH = `0x${"0".repeat(64)}` as `0x${string}`;

// Mirror of the contract's bit-packed flags.
const F_RELEASED = 1;
const F_DISPUTED = 2;
const F_REVISION_PENDING = 4;
const F_REVISION_EXPIRED = 8;
const isReleased = (m: Milestone) => (m.flags & F_RELEASED) !== 0;
const isDisputed = (m: Milestone) => (m.flags & F_DISPUTED) !== 0;
const isPending = (m: Milestone) => (m.flags & F_REVISION_PENDING) !== 0;
const isExpired = (m: Milestone) => (m.flags & F_REVISION_EXPIRED) !== 0;

describe("MilestoneEscrow (PoW)", async function () {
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

    const escrow = await viem.deployContract("MilestoneEscrow", [
      mockUSDC.address,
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

  async function createAndFund(
    f: Fixture,
    amounts: bigint[],
    names: string[] = amounts.map((_, i) => `Milestone ${i + 1}`),
    freelancerAddress?: Address,
  ): Promise<bigint> {
    const { escrow, mockUSDC, client, freelancer, arbitrator, mockAavePool } =
      f;
    const hired = freelancerAddress ?? freelancer.account.address;
    const total = amounts.reduce((a, b) => a + b, 0n);

    await escrow.write.createEscrow(
      [
        "Pilot Project",
        hired,
        arbitrator.account.address,
        mockAavePool.address,
        names,
        amounts,
      ],
      { account: client.account },
    );

    const id = ((await escrow.read.getEscrowCount()) as bigint) - 1n;

    await mockUSDC.write.approve([escrow.address, total], {
      account: client.account,
    });
    await escrow.write.fundEscrow([id, total], { account: client.account });

    return id;
  }

  async function submit(
    f: Fixture,
    id: bigint,
    index: bigint,
    hash: `0x${string}`,
    uri = "ipfs://bafytest",
    who: "client" | "freelancer" = "freelancer",
  ) {
    return f.escrow.write.submitMilestone([id, index, hash, uri], {
      account: who === "client" ? f.client.account : f.freelancer.account,
    });
  }

  async function simulateYield(f: Fixture, amount: bigint) {
    await f.mockAavePool.write.simulateYield([f.escrow.address, amount]);
  }

  // =============================================================
  // Original behavior, preserved
  // =============================================================

  await it("T1: creates an escrow with milestones", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, client, freelancer, arbitrator, mockAavePool } = f;

    await escrow.write.createEscrow(
      [
        "Cairo Tower Phase 1",
        freelancer.account.address,
        arbitrator.account.address,
        mockAavePool.address,
        ["Concept Design", "Detailed Design"],
        [USDC("300"), USDC("700")],
      ],
      { account: client.account },
    );

    const d = (await escrow.read.getEscrow([0n])) as EscrowDetails;
    assert.equal(d.projectName, "Cairo Tower Phase 1");
    assert.equal(d.milestones[0].name, "Concept Design");
    assert.equal(d.totalAmount, USDC("1000"));
    assert.equal(d.state, 0);
  });

  await it("T2: funds and records Aave shares", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(d.totalAmount, USDC("1000"));
    assert.equal(d.state, 1);
    assert.equal(d.yieldActive, true);
    assert.equal(
      await f.mockAToken.read.balanceOf([f.escrow.address]),
      USDC("1000"),
    );
  });

  // =============================================================
  // PoW: submission
  // =============================================================

  await it("T3: first submission stores hash, revision=1, timer set", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://bafyrev1");

    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(d.milestones[0].workHash, HASH_1);
    assert.equal(d.milestones[0].workRevision, 1n);
    assert.ok(d.milestones[0].workSubmittedAt > 0n);
    assert.equal(isPending(d.milestones[0]), false);
  });

  await it("T3b: rejects empty hash", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await assert.rejects(
      submit(f, id, 0n, ZERO_HASH, "ipfs://x"),
      /Empty hash/,
    );
  });

  await it("T3c: rejects submission from client (freelancer only)", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await assert.rejects(
      submit(f, id, 0n, HASH_1, "ipfs://a", "client"),
      /Only freelancer/,
    );
  });

  // =============================================================
  // Release / auto-release preserved
  // =============================================================

  await it("T4: releases after 7 days with no yield", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(SEVEN_DAYS));

    const before = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;
    await f.escrow.write.releaseMilestone([id, 0n], {
      account: f.client.account,
    });
    const after = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;

    assert.equal(after - before, USDC("300"));
    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(isReleased(d.milestones[0]), true);
    assert.equal(isReleased(d.milestones[1]), false);
    assert.equal(d.state, 1);
  });

  await it("T5: auto-releases after 14 days", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(FOURTEEN_DAYS));

    const before = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;
    await f.escrow.write.autoReleaseMilestone([id, 0n]);
    const after = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;
    assert.equal(after - before, USDC("300"));
  });

  await it("T6: marks escrow Released after all milestones", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);

    for (const i of [0n, 1n]) {
      await submit(f, id, i, HASH_1, "ipfs://a");
      await networkHelpers.time.increase(Number(SEVEN_DAYS));
      await f.escrow.write.releaseMilestone([id, i], {
        account: f.client.account,
      });
    }

    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(d.state, 2);
  });

  // =============================================================
  // Disputes
  // =============================================================

  await it("T7a: rejects dispute before any submission", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await assert.rejects(
      f.escrow.write.raiseDispute([id, 0n], { account: f.client.account }),
      /No work submitted/,
    );
  });

  await it("T7b: allows dispute after submission", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.raiseDispute([id, 0n], {
      account: f.client.account,
    });
    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(isDisputed(d.milestones[0]), true);
  });

  await it("T8: resolves dispute in freelancer's favor", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.raiseDispute([id, 0n], {
      account: f.client.account,
    });

    const before = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;

    await f.escrow.write.resolveDispute(
      [id, 0n, f.freelancer.account.address],
      { account: f.arbitrator.account },
    );

    const after = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;

    assert.equal(after - before, USDC("300"));

    const d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(isDisputed(d.milestones[0]), false);
    assert.equal(isReleased(d.milestones[0]), true);
  });

  // =============================================================
  // Yield 70/30
  // =============================================================

  await it("T9: splits yield 70/30 on milestone release", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const { escrow, mockUSDC, client, freelancer } = f;
    const id = await createAndFund(f, [USDC("1000"), USDC("1000")]);

    await simulateYield(f, USDC("100"));

    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(SEVEN_DAYS));

    const fBefore = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const cBefore = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    await escrow.write.releaseMilestone([id, 0n], { account: client.account });

    const fAfter = (await mockUSDC.read.balanceOf([
      freelancer.account.address,
    ])) as bigint;
    const cAfter = (await mockUSDC.read.balanceOf([
      client.account.address,
    ])) as bigint;

    assert.equal(fAfter - fBefore, USDC("1035"));
    assert.equal(cAfter - cBefore, USDC("15"));
  });

  // =============================================================
  // Revision flow
  // =============================================================

  await it("T10: rejects resubmission without a client request", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await assert.rejects(
      submit(f, id, 0n, HASH_2, "ipfs://b"),
      /No revision requested/,
    );
  });

  await it("T11: rejects requestRevision with no submission", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await assert.rejects(
      f.escrow.write.requestRevision([id, 0n], {
        account: f.client.account,
      }),
      /No work submitted/,
    );
  });

  await it("T12: allows resubmission after client request; revision=2, timer resets, flag clears", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(DAY));

    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    let d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(isPending(d.milestones[0]), true);
    assert.ok(d.milestones[0].revisionDeadline > 0n);

    await submit(f, id, 0n, HASH_2, "ipfs://b");
    d = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(d.milestones[0].workHash, HASH_2);
    assert.equal(d.milestones[0].workRevision, 2n);
    assert.equal(isPending(d.milestones[0]), false);
    assert.equal(d.milestones[0].revisionDeadline, 0n);
  });

  await it("T13: review timer restarts on authorized resubmission", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(10n * DAY));
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    await submit(f, id, 0n, HASH_2, "ipfs://b");
    await networkHelpers.time.increase(Number(10n * DAY));

    // 20 days from r1, but only 10 from r2 → auto-release still blocked.
    await assert.rejects(
      f.escrow.write.autoReleaseMilestone([id, 0n]),
      /14-day window not passed/,
    );

    await networkHelpers.time.increase(Number(4n * DAY));
    await f.escrow.write.autoReleaseMilestone([id, 0n]);
  });

  await it("T14: rejects requestRevision after release", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(SEVEN_DAYS));
    await f.escrow.write.releaseMilestone([id, 0n], {
      account: f.client.account,
    });
    await assert.rejects(
      f.escrow.write.requestRevision([id, 0n], {
        account: f.client.account,
      }),
      /Released/,
    );
  });

  await it("T15: rejects resubmission after release", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(SEVEN_DAYS));
    await f.escrow.write.releaseMilestone([id, 0n], {
      account: f.client.account,
    });
    await assert.rejects(submit(f, id, 0n, HASH_2, "ipfs://b"), /Released/);
  });

  await it("T16: rejects revision request while another is pending", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    await assert.rejects(
      f.escrow.write.requestRevision([id, 0n], {
        account: f.client.account,
      }),
      /already pending/,
    );
  });

  // =============================================================
  // Pending revision blocks release
  // =============================================================

  await it("T17: pending revision blocks both release and auto-release", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await networkHelpers.time.increase(Number(12n * DAY));
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    await networkHelpers.time.increase(Number(3n * DAY)); // past 14d from r1

    await assert.rejects(
      f.escrow.write.autoReleaseMilestone([id, 0n]),
      /Revision pending/,
    );
    await assert.rejects(
      f.escrow.write.releaseMilestone([id, 0n], {
        account: f.client.account,
      }),
      /Revision pending/,
    );
  });

  // =============================================================
  // Revision timeout / forfeit
  // =============================================================

  await it("T18: forfeitRevision rejected before deadline", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    await assert.rejects(
      f.escrow.write.forfeitRevision([id, 0n], {
        account: f.client.account,
      }),
      /Deadline not passed/,
    );
  });

  await it("T19: forfeitRevision unlocks release after 7-day freelancer window", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });

    await networkHelpers.time.increase(Number(SEVEN_DAYS + 1n));
    await f.escrow.write.forfeitRevision([id, 0n], {
      account: f.client.account,
    });

    const d1 = (await f.escrow.read.getEscrow([id])) as EscrowDetails;
    assert.equal(isPending(d1.milestones[0]), false);
    assert.equal(isExpired(d1.milestones[0]), true);

    await networkHelpers.time.increase(Number(SEVEN_DAYS));
    const before = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;
    await f.escrow.write.releaseMilestone([id, 0n], {
      account: f.client.account,
    });
    const after = (await f.mockUSDC.read.balanceOf([
      f.freelancer.account.address,
    ])) as bigint;
    assert.equal(after - before, USDC("300"));
  });

  await it("T20: submission after forfeit is rejected", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);
    await submit(f, id, 0n, HASH_1, "ipfs://a");
    await f.escrow.write.requestRevision([id, 0n], {
      account: f.client.account,
    });
    await networkHelpers.time.increase(Number(SEVEN_DAYS + 1n));
    await f.escrow.write.forfeitRevision([id, 0n], {
      account: f.client.account,
    });

    await assert.rejects(
      submit(f, id, 0n, HASH_2, "ipfs://b"),
      /Revision window expired/,
    );
  });

  await it("T21: MAX_REVISIONS cap enforced", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("300"), USDC("700")]);

    // r1
    await submit(f, id, 0n, HASH_1, "ipfs://a");

    // r2..r5
    for (const h of [HASH_2, HASH_3, HASH_4, HASH_5]) {
      await f.escrow.write.requestRevision([id, 0n], {
        account: f.client.account,
      });
      await submit(f, id, 0n, h, "ipfs://x");
    }

    // 6th request should revert
    await assert.rejects(
      f.escrow.write.requestRevision([id, 0n], {
        account: f.client.account,
      }),
      /Max revisions/,
    );
  });

  // =============================================================
  // Rounding sweep
  // =============================================================

  await it("T22: final milestone sweeps rounding dust", async () => {
    const f = await networkHelpers.loadFixture(deployEscrowFixture);
    const id = await createAndFund(f, [USDC("100"), USDC("100"), USDC("100")]);

    // 7 wei of yield across 3 milestones leaves 1 wei dust per
    // proportional split. Final milestone must sweep it.
    await simulateYield(f, 7n);

    const clientStart = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    let totalToFreelancer = 0n;

    for (const i of [0n, 1n, 2n]) {
      await submit(f, id, i, HASH_1, "ipfs://a");
      await networkHelpers.time.increase(Number(SEVEN_DAYS));

      const before = (await f.mockUSDC.read.balanceOf([
        f.freelancer.account.address,
      ])) as bigint;
      await f.escrow.write.releaseMilestone([id, i], {
        account: f.client.account,
      });
      const after = (await f.mockUSDC.read.balanceOf([
        f.freelancer.account.address,
      ])) as bigint;

      totalToFreelancer += after - before;
    }

    const clientEnd = (await f.mockUSDC.read.balanceOf([
      f.client.account.address,
    ])) as bigint;

    // Contract must be fully drained.
    assert.equal(await f.escrow.read.totalScaledATokenShares(), 0n);
    assert.equal(await f.escrow.read.totalYieldPrincipal(), 0n);

    // Everything 300 + 7 must have reached freelancer + client.
    assert.equal(
      totalToFreelancer + (clientEnd - clientStart),
      USDC("300") + 7n,
    );
  });
});
