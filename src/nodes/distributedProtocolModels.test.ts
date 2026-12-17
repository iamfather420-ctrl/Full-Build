import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulateChandyLamportSnapshot, simulateRaftConsensus } from './distributedProtocolModels';

test('Chandy-Lamport records every process and an in-transit channel message', () => {
  const result = simulateChandyLamportSnapshot();
  assert.equal(result.passed, true);
  assert.deepEqual(result.process_states_recorded.sort(), ['A', 'B', 'C']);
  assert.equal(result.in_transit_message_recorded, true);
  assert.equal(result.channel_states['C->A'].length, 1);
});

test('Raft elects a majority leader, replicates a log entry, and rejects stale terms', () => {
  const result = simulateRaftConsensus();
  assert.equal(result.passed, true);
  assert.equal(result.leader_id, 'A');
  assert.equal(result.votes_received, 3);
  assert.equal(result.stale_term_rejected, true);
  assert.deepEqual(result.commit_indexes, { A: 1, B: 1, C: 1 });
});

test('escrow model enforces a two-of-three signature quorum and rejects replay', async () => {
  const { simulateEscrowQuorum } = await import('./distributedProtocolModels');
  const result = simulateEscrowQuorum();
  assert.equal(result.passed, true);
  assert.equal(result.valid_signatures, 3);
  assert.equal(result.release_authorized, true);
  assert.equal(result.insufficient_quorum_rejected, true);
  assert.equal(result.replay_release_rejected, true);
  assert.equal(result.unauthorized_refund_rejected, true);
  assert.equal(result.live_funds_moved, false);
  assert.equal(result.contract_deployed, false);
});

test('Two Generals final-message-loss model rejects every finite acknowledgement bound without altering the paradox catalog', async () => {
  const { simulateTwoGeneralsImpossibility } = await import('./distributedProtocolModels');
  const result = simulateTwoGeneralsImpossibility(16);
  assert.equal(result.passed, true);
  assert.equal(result.finite_protocols_checked, 17);
  assert.equal(result.final_message_loss_witnesses, 17);
  assert.equal(result.indistinguishable_sender_histories_verified, true);
  assert.equal(result.inductive_final_message_argument_verified, true);
  assert.equal(result.no_finite_acknowledgement_guarantees_common_knowledge, true);
});
