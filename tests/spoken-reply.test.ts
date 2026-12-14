import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AssistantOperation, ConversationHistory, ConversationMessage } from '../packages/domain/assistant';
import { canFollowReply, spokenReply } from '../apps/client/src/spoken-reply.js';

const binding = { nativeId: 'session', nativeKey: 'chat-key', connectionGeneration: 'current' };
const origin = { ...binding, nativeRunId: 'submitted-run' };
const turn = { conversationId: 'chat', operationId: 'request', expires: Number.MAX_SAFE_INTEGER, listenAfter: true, origin };
const operation = {
  ...origin,
  id: turn.operationId,
  conversationId: turn.conversationId,
  state: 'completed',
  text: 'Your outline is ready.',
} as AssistantOperation;
const reply: ConversationMessage = {
  id: 'native-message',
  novaId: 'saved-message',
  operationId: operation.id,
  runId: 'submitted-run',
  source: { ...binding, bindingId: 'binding', kind: 'native', observedAt: '2026-12-14T12:00:00Z' },
  role: 'assistant',
  text: 'Your outline is ready.',
  textHash: 'original',
  delivery: 'completed',
  attachments: [],
};
const finished = { turn, id: reply.novaId!, textHash: reply.textHash, content: reply.text };
const history = (message: ConversationMessage): ConversationHistory => ({
  conversationId: turn.conversationId,
  nativeId: binding.nativeId,
  messages: [message],
  activeRunIds: [],
  hasMore: false,
});
const saved: ConversationHistory = {
  ...history(reply),
  activeRunIds: null,
  retained: { complete: false },
  transcript: {
    revision: 1, savedMessages: 1, complete: false, conflicts: 0, unavailableAttachments: 0,
    bindings: [{ id: 'binding', nativeId: binding.nativeId, complete: false, status: 'partial', observedAt: reply.source!.observedAt }],
  },
};

test('a retained operation ID cannot authorize playback of a different native run', () => {
  const changed = history({ ...reply, runId: 'different-run' });
  assert.equal(spokenReply(turn, [operation], changed), undefined);
});

test('a different run cannot restart listening after the matching reply finished speaking', () => {
  assert.equal(canFollowReply(finished, [operation], history(reply)), true);
  const refreshed = history({ ...reply, runId: 'different-run' });
  assert.equal(canFollowReply(finished, [operation], refreshed), false);
});

test('an exact operation or native run remains usable when the other ID is missing', () => {
  for (const message of [{ ...reply, runId: undefined }, { ...reply, operationId: undefined }]) {
    assert.equal(spokenReply(turn, [operation], history(message)), message);
    assert.equal(canFollowReply(finished, [operation], history(message)), true);
  }
});

test('a message without a run must still belong to the original operation and binding', () => {
  for (const change of [
    { operationId: undefined },
    { operationId: 'different' },
    { source: { ...reply.source!, connectionGeneration: 'prior' } },
    { source: { ...reply.source!, nativeKey: 'old-chat-key' } },
    { source: { ...reply.source!, nativeId: 'different-session' } },
  ]) {
    const changed = history({ ...reply, runId: undefined, ...change });
    assert.equal(spokenReply(turn, [operation], changed), undefined);
    assert.equal(canFollowReply(finished, [operation], changed), false);
  }
});

test('a rebound operation and matching refreshed history cannot inherit the submitted voice turn', () => {
  for (const change of [
    { nativeId: 'other-session' },
    { nativeKey: 'other-chat-key' },
    { connectionGeneration: 'replacement' },
    { nativeRunId: 'replacement-run' },
  ]) {
    const current = { ...operation, ...change };
    const source = {
      ...reply.source!,
      nativeId: current.nativeId,
      nativeKey: current.nativeKey,
      connectionGeneration: current.connectionGeneration,
    };
    const refreshed = {
      ...history({ ...reply, runId: current.nativeRunId!, source }),
      nativeId: current.nativeId,
    };
    assert.equal(spokenReply(turn, [current], refreshed), undefined);
    assert.equal(canFollowReply(finished, [current], refreshed), false);
  }
});

test('the original session may acquire its first run ID after the submission receipt', () => {
  const pending = { ...turn, origin: { ...origin, nativeRunId: null } };
  assert.equal(spokenReply(pending, [operation], history(reply)), reply);
  assert.equal(canFollowReply({ ...finished, turn: pending }, [operation], history(reply)), true);
});

test('conflicting or unavailable saved transcripts prevent both playback and follow-up', () => {
  assert.equal(canFollowReply(finished, [operation], saved), true);
  for (const issue of [{ conflicts: 1 }, { bindingUnavailable: true }]) {
    const changed = { ...saved, transcript: { ...saved.transcript!, ...issue } };
    assert.equal(spokenReply(turn, [operation], changed), undefined);
    assert.equal(canFollowReply(finished, [operation], changed), false);
  }
});

test('a completed operation waits for its saved native message to finish before speaking', () => {
  // A native page captured during streaming has no delivery marker. The operation
  // can settle before the next history refresh updates that same saved message.
  for (const message of [{ ...reply, text: 'Your outline', textHash: 'partial' }, reply]) {
    const stale = { ...saved, messages: [{ ...message, delivery: undefined }] };
    const heard = { ...finished, textHash: message.textHash, content: message.text };
    assert.equal(spokenReply(turn, [operation], stale), undefined);
    assert.equal(canFollowReply(heard, [operation], stale), false);
  }
  assert.equal(spokenReply(turn, [operation], saved), reply);
  assert.equal(canFollowReply(finished, [operation], saved), true);
});

test('follow-up checks the actual spoken words even when native text and hash stay the same', () => {
  const authoredText = 'A revised outline is ready.';
  const changed = history({ ...reply, authoredText });
  assert.equal(canFollowReply(finished, [operation], changed), false);
  assert.equal(canFollowReply({ ...finished, content: authoredText }, [operation], changed), true);
});
