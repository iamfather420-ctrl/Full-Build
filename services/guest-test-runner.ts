import { createHash, createPublicKey, randomUUID, verify as verifySignature } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { neon } from "@neondatabase/serverless";
import { signGuestReceipt } from "../src/enterprise/guest-receipt-signature.js";
import { createS3EnterpriseArtifactStore } from "../src/enterprise/artifact-store.js";
import { redactGuestReceiptForStorage, verifyGuestInputFingerprintKey } from "../src/enterprise/guest-input-evidence.js";
import { IsolatedExecutionSandbox } from "../src/security/IsolatedExecutionSandbox.js";
import { validateGuestDockerMtls } from "./guest-runner-docker-config.js";
import { buildGuestExecutionReceipt } from "./guest-runner-receipt.js";
import {
  appendLifecycle,
  claimDecision,
  createInFlightGate,
  createWorkerHeartbeat,
  executionVerifiedBody,
  guestRunnerWorkerId,
  inspectDockerCertificates,
  livenessBody,
  missingGuestRunnerConfig,
  type GuestLifecycleState,
  type LifecycleEvent,
} from "./guest-runner-operations.js";

// FILE RESTORED IN FOLLOW-UP — this intermediate marker should not remain.
export {};
