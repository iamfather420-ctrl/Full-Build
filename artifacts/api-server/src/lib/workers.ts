/**
 * SOLVEX Pillar 1 — 54 logical Tether nodes on one bounded physical worker.
 *
 * Each logical node retains its own identity, status, operation counter and
 * Lamport clock. A single Worker Thread hosts these lightweight actors so the
 * 54-node topology does not require 54 separate V8 isolates/native stacks.
 * Their matching hash echoes are responsiveness telemetry only: they are not
 * independent semantic verifiers, factual evidence, or business-solution proof.
 *
 * TETHER SYNAPSE: Atomics-based SharedArrayBuffer for L1-L5 synchronization.
 * Layout (Int32, 8 slots × 4 bytes):
 *   [0] tether_state  [1] entropy_ppm  [2] consensus_round
 *   [3] collapse_count [4] active_nodes [5] lamport_tick
 *   [6] total_ops_k [7] reserved
 */
import { Worker } from "worker_threads";
import crypto from "crypto";
import { logger } from "./logger";
import { tickLamport } from "./lamport";

const TETHER_BUFFER = new SharedArrayBuffer(8 * Int32Array.BYTES_PER_ELEMENT);
export const tether = new Int32Array(TETHER_BUFFER);

export const TETHER_SLOTS = {
  STATE: 0, ENTROPY_PPM: 1, CONSENSUS_ROUND: 2, COLLAPSE_COUNT: 3,
  ACTIVE_NODES: 4, LAMPORT: 5, TOTAL_OPS_K: 6, RESERVED: 7,
} as const;

export const tetherWrite = (slot: number, value: number) => Atomics.store(tether, slot, value);
export const tetherRead = (slot: number) => Atomics.load(tether, slot);
export const tetherAdd = (slot: number, delta: number) => Atomics.add(tether, slot, delta);

const NODE_COUNT = 54;
const CONSENSUS_QUORUM = 28;
const CONSENSUS_TIMEOUT_MS = 500;

// One isolate schedules all 54 logical actors. No artificial high-frequency
// hashing loop is needed: probes hash on demand and heartbeats remain bounded.
const WORKER_CODE = `
const { parentPort, workerData } = require('worker_threads');
const crypto = require('crypto');
const nodes = Array.from({ length: workerData.nodeCount }, (_, id) => ({
  id, ops: 0, lamport: 0,
}));
const tether = new Int32Array(workerData.tetherBuffer);
const SLOT_TOTAL_OPS_K = 6;
const SLOT_ACTIVE_NODES = 4;
const SLOT_LAMPORT = 5;

Atomics.store(tether, SLOT_ACTIVE_NODES, nodes.length);

setInterval(() => {
  let highestLamport = 0;
  for (const node of nodes) {
    node.ops += 1;
    node.lamport += 1;
    highestLamport = Math.max(highestLamport, node.lamport);
    parentPort.postMessage({
      type: 'ops',
      count: node.ops,
      nodeId: node.id,
      lamport: node.lamport,
    });
    node.ops = 0;
  }
  Atomics.add(tether, SLOT_TOTAL_OPS_K, nodes.length);
  Atomics.store(tether, SLOT_LAMPORT, highestLamport);
}, 1000);

parentPort.on('message', (msg) => {
  if (msg.type !== 'CONSENSUS_PROBE') return;
  const vote = crypto.createHash('sha256').update(msg.challenge).digest('hex');
  for (const node of nodes) {
    node.lamport = Math.max(node.lamport, msg.lamport) + 1;
    parentPort.postMessage({
      type: 'CONSENSUS_VOTE',
      round: msg.round,
      vote,
      nodeId: node.id,
      lamport: node.lamport,
    });
  }
  Atomics.store(tether, SLOT_LAMPORT, Math.max(...nodes.map((node) => node.lamport)));
});
`;

interface WorkerNode {
  id: number;
  ops: number;
  lamport: number;
  status: "ACTIVE" | "FAULTED" | "ISOLATED";
}

interface ConsensusRecord {
  round: number;
  challenge: string;
  quorumMet: boolean;
  respondents: number;
  byzantineFaults: number;
  committedHash: string;
  lamportTick: number;
  timestamp: number;
}

const pool: WorkerNode[] = [];
let initialized = false;
let gridWorker: Worker | null = null;
let physicalWorkerActive = false;
let shuttingDown = false;
let consensusTimer: NodeJS.Timeout | null = null;
let consensusRound = 0;
let lastConsensus: ConsensusRecord | null = null;
let consecutiveFailures = 0;
let systemIsolated = false;

const pendingVotes = new Map<number, Array<{ nodeId: number; vote: string; lamport: number }>>();

const markAllNodesFaulted = (): void => {
  for (const node of pool) node.status = "FAULTED";
  physicalWorkerActive = false;
  systemIsolated = true;
  tetherWrite(TETHER_SLOTS.ACTIVE_NODES, 0);
};

export const initializeWorkerPool = (): void => {
  if (initialized) return;
  initialized = true;
  shuttingDown = false;
  pool.splice(0, pool.length, ...Array.from({ length: NODE_COUNT }, (_, id) => ({
    id, ops: 0, lamport: 0, status: "ACTIVE" as const,
  })));

  try {
    gridWorker = new Worker(WORKER_CODE, {
      eval: true,
      // A single isolate hosts 54 logical nodes; retain ordinary safe limits.
      resourceLimits: {
        maxOldGenerationSizeMb: 16,
        maxYoungGenerationSizeMb: 4,
        codeRangeSizeMb: 4,
        stackSizeMb: 1,
      },
      workerData: { nodeCount: NODE_COUNT, tetherBuffer: TETHER_BUFFER },
    });
  } catch (error) {
    initialized = false;
    pool.splice(0);
    throw error;
  }

  const worker = gridWorker;
  physicalWorkerActive = true;
  worker.on("message", (msg: any) => {
    const node = pool[msg.nodeId];
    if (!node || node.id !== msg.nodeId) return;
    if (msg.type === "ops") {
      node.ops = msg.count;
      node.lamport = msg.lamport;
    } else if (msg.type === "CONSENSUS_VOTE") {
      pendingVotes.get(msg.round)?.push({
        nodeId: msg.nodeId,
        vote: msg.vote,
        lamport: msg.lamport,
      });
    }
  });
  worker.on("error", (error) => {
    logger.error({ error }, "Tether physical worker failed; all logical nodes fail closed");
    markAllNodesFaulted();
  });
  worker.on("exit", (code) => {
    if (!shuttingDown && code !== 0) {
      logger.error({ code }, "Tether physical worker exited unexpectedly");
      markAllNodesFaulted();
    }
  });

  logger.info(
    { logicalNodes: NODE_COUNT, physicalWorkers: 1, quorum: CONSENSUS_QUORUM },
    "SOLVEX: 54 logical-node Tether grid active on one physical worker",
  );
  consensusTimer = setInterval(runConsensusRound, 10_000);
};

export const shutdownWorkerPool = async (): Promise<void> => {
  shuttingDown = true;
  if (consensusTimer) clearInterval(consensusTimer);
  consensusTimer = null;
  const worker = gridWorker;
  gridWorker = null;
  physicalWorkerActive = false;
  if (worker) await worker.terminate();
  pool.splice(0);
  initialized = false;
  tetherWrite(TETHER_SLOTS.ACTIVE_NODES, 0);
};

async function dispatchProbe(round: number, challenge: string, lamport: number): Promise<number> {
  const active = pool.filter((node) => node.status === "ACTIVE");
  if (!gridWorker || !physicalWorkerActive || active.length === 0) return 0;
  pendingVotes.set(round, []);
  try {
    gridWorker.postMessage({ type: "CONSENSUS_PROBE", challenge, round, lamport });
    return active.length;
  } catch (error) {
    logger.warn({ round, error }, "Tether probe dispatch failed; logical nodes faulted");
    markAllNodesFaulted();
    return 0;
  }
}

async function runConsensusRound(): Promise<void> {
  const round = ++consensusRound;
  const challenge = crypto.randomBytes(16).toString("hex");
  const activeCount = await dispatchProbe(round, challenge, tickLamport());
  if (activeCount === 0) return;

  await new Promise((resolve) => setTimeout(resolve, CONSENSUS_TIMEOUT_MS));
  const votes = pendingVotes.get(round) ?? [];
  pendingVotes.delete(round);
  const expectedHash = crypto.createHash("sha256").update(challenge).digest("hex");
  const uniqueVotes = [...new Map(votes.map((vote) => [vote.nodeId, vote])).values()];
  const correct = uniqueVotes.filter((vote) => vote.vote === expectedHash);
  const byzantine = uniqueVotes.filter((vote) => vote.vote !== expectedHash);
  for (const fault of byzantine) {
    const node = pool.find((candidate) => candidate.id === fault.nodeId);
    if (node) node.status = "FAULTED";
  }

  const quorumMet = correct.length >= CONSENSUS_QUORUM;
  const highestLamport = Math.max(...uniqueVotes.map((vote) => vote.lamport), 0);
  lastConsensus = {
    round, challenge, quorumMet, respondents: uniqueVotes.length,
    byzantineFaults: byzantine.length,
    committedHash: quorumMet ? expectedHash : "UNCOMMITTED",
    lamportTick: highestLamport, timestamp: Date.now(),
  };

  if (!quorumMet) {
    consecutiveFailures++;
    logger.warn({ round, respondents: uniqueVotes.length, required: CONSENSUS_QUORUM, consecutiveFailures }, "Consensus quorum not met");
    if (consecutiveFailures >= 3) {
      logger.error("AUTONOMIC ISOLATION: 3 consecutive consensus failures. Entering SYSTEM_STATIC.");
      systemIsolated = true;
      process.emit("SIGUSR2");
    }
  } else {
    consecutiveFailures = 0;
    systemIsolated = false;
  }
}

export const getAggregatedOps = (): number =>
  pool.filter((node) => node.status === "ACTIVE").reduce((total, node) => total + node.ops, 0);

export const getWorkerStatus = () =>
  pool.map((node) => ({ id: node.id, ops: node.ops, lamport: node.lamport, status: node.status }));

// Physical worker count is deliberately distinct from the 54 logical node count.
export const getPhysicalNodeCount = (): number => physicalWorkerActive ? 1 : 0;
export const getLastConsensus = (): ConsensusRecord | null => lastConsensus;
export const isSystemIsolated = (): boolean => systemIsolated;

export interface TetherProbeReceipt {
  state: "SYNCHRONIZED" | "QUORUM_NOT_MET" | "WORKER_POOL_NOT_READY";
  mode: "DETERMINISTIC_WORKER_RESPONSIVENESS_ONLY";
  workerPoolSize: number;
  activeNodes: number;
  respondents: number;
  quorumRequired: number;
  round: number | null;
  challengeSha256: string | null;
  committedHash: string;
  lamportTick: number;
  timestamp: number | null;
  semanticProof: false;
  factualVerification: "UNVERIFIED";
  releaseAuthorization: "BLOCKED";
}

export const triggerConsensusProbe = async (seed: string): Promise<TetherProbeReceipt> => {
  const activeCount = pool.filter((node) => node.status === "ACTIVE").length;
  if (pool.length !== NODE_COUNT || !gridWorker || !physicalWorkerActive) {
    return {
      state: "WORKER_POOL_NOT_READY",
      mode: "DETERMINISTIC_WORKER_RESPONSIVENESS_ONLY",
      workerPoolSize: pool.length,
      activeNodes: activeCount,
      respondents: 0,
      quorumRequired: CONSENSUS_QUORUM,
      round: null,
      challengeSha256: null,
      committedHash: "UNCOMMITTED",
      lamportTick: 0,
      timestamp: null,
      semanticProof: false,
      factualVerification: "UNVERIFIED",
      releaseAuthorization: "BLOCKED",
    };
  }

  const round = ++consensusRound;
  const challenge = crypto.createHash("sha256").update(seed).digest("hex");
  const dispatched = await dispatchProbe(round, challenge, tickLamport());
  await new Promise((resolve) => setTimeout(resolve, CONSENSUS_TIMEOUT_MS));
  const votes = pendingVotes.get(round) ?? [];
  pendingVotes.delete(round);
  const uniqueVotes = [...new Map(votes.map((vote) => [vote.nodeId, vote])).values()];
  const expectedHash = crypto.createHash("sha256").update(challenge).digest("hex");
  const correct = uniqueVotes.filter((vote) => vote.vote === expectedHash);
  const byzantine = uniqueVotes.filter((vote) => vote.vote !== expectedHash);
  const highestLamport = Math.max(...uniqueVotes.map((vote) => vote.lamport), 0);
  const quorumMet = correct.length >= CONSENSUS_QUORUM;
  const timestamp = Date.now();

  lastConsensus = {
    round, challenge, quorumMet, respondents: uniqueVotes.length,
    byzantineFaults: byzantine.length,
    committedHash: quorumMet ? expectedHash : "UNCOMMITTED",
    lamportTick: highestLamport, timestamp,
  };
  tetherWrite(TETHER_SLOTS.CONSENSUS_ROUND, round);
  tetherWrite(TETHER_SLOTS.ACTIVE_NODES, pool.filter((node) => node.status === "ACTIVE").length);
  tetherWrite(TETHER_SLOTS.LAMPORT, highestLamport);

  logger.info(
    { round, logicalNodes: dispatched, physicalWorkers: 1, respondents: uniqueVotes.length, quorumMet },
    "TETHER_SYNC: logical-node responsiveness probe completed",
  );

  return {
    state: quorumMet ? "SYNCHRONIZED" : "QUORUM_NOT_MET",
    mode: "DETERMINISTIC_WORKER_RESPONSIVENESS_ONLY",
    workerPoolSize: pool.length,
    activeNodes: dispatched,
    respondents: uniqueVotes.length,
    quorumRequired: CONSENSUS_QUORUM,
    round,
    challengeSha256: challenge,
    committedHash: quorumMet ? expectedHash : "UNCOMMITTED",
    lamportTick: highestLamport,
    timestamp,
    semanticProof: false,
    factualVerification: "UNVERIFIED",
    releaseAuthorization: "BLOCKED",
  };
};
