import assert from 'node:assert/strict';
import test from 'node:test';
import type { Conversation, ConversationHistory, AssistantModel } from '../packages/domain/assistant';
import type { ChatGptAccount, ChatGptAccountStatus } from '../packages/domain/sign-in';
import type { Snapshot } from '../packages/domain/contracts';
import { contextMeter, contextReadKey, usageSummary } from '../apps/client/src/assistant-meters';
import { assistantLead, mainChatTarget, agentLook } from '../apps/client/src/assistant-people';
import { modelSections } from '../apps/client/src/model-list';
import { conversationUsage } from '../apps/service/conversation-usage.js';
import { dictationRoute } from '../apps/service/voice.js';

const chat = { id: 'chat', nativeId: 'native', space: 'chat' } as Conversation;

test('only an opted-in current lead becomes the Assistant, with current art and no change to stored fallbacks', () => {
  const lead = { id: 'lead', revision: 4, value: { name: 'Host', appearance: 'current', archived: false } };
  const roles = { epoch: 'workspace', matches: { nova: { id: lead.id, revision: 4 } }, useAsAssistant: true };
  const workspace = { epoch: roles.epoch, teamRoles: roles, records: { agent: [lead] } } as unknown as Snapshot;
  assert.equal(assistantLead(workspace), lead);
  assert.equal(agentLook(workspace, lead.id, 'captured'), 'current');
  assert.equal(assistantLead({ ...workspace, epoch: 'other' }), undefined);
  roles.useAsAssistant = false;
  assert.equal(assistantLead(workspace), undefined);
  roles.useAsAssistant = true;
  lead.revision++;
  assert.equal(assistantLead(workspace), undefined);
  assert.equal(agentLook(workspace, lead.id, 'captured'), 'current');
  roles.matches.nova.revision++;
  lead.value.archived = true;
  assert.equal(assistantLead(workspace), undefined);
  assert.equal(agentLook(workspace, lead.id, 'captured'), 'captured');
});

test('opening the lead returns to a main chat or a new draft, never a specialist, Work or Deleted chat', () => {
  const direct: Conversation = { ...chat, id: 'direct', directAgent: {
    format: 1, recipient: { agentId: 'agent:person', agentRevision: 1 },
    createdBy: { requestId: crypto.randomUUID(), epoch: crypto.randomUUID(), deviceId: 'test' },
    design: { name: 'One', position: 'Planner', purpose: 'Plan', instructions: '', knowledge: '',
      nonGoals: '', reviewCriteria: '', appearance: null, archived: false },
  } };
  const work = { ...chat, id: 'work', space: 'work' as const };
  const rows = [chat, direct, work, { ...chat, id: 'archived', archived: true }, { ...chat, id: 'removed', deleted: true }];
  assert.equal(mainChatTarget(rows, 'direct', 'chat'), 'chat');
  assert.equal(mainChatTarget(rows, 'chat', 'direct'), 'chat');
  for (const id of ['direct', 'work', 'archived', 'removed', 'missing']) assert.equal(mainChatTarget(rows, id, id), null);
});

test('a saved transcript can display a fresh reading only for the same session, model and connection', () => {
  const current = { ...chat, model: 'chat-v1', nativeKey: 'key', connectionGeneration: 'active' };
  const history: ConversationHistory = {
    conversationId: current.id, nativeId: 'native', messages: [], activeRunIds: null, hasMore: false,
    retained: { complete: true }, contextUsage: { contextTokens: 1000, usedTokens: 0 },
    transcript: { revision: 1, savedMessages: 1, complete: true, conflicts: 0, unavailableAttachments: 0, bindings: [] },
  };
  const key = contextReadKey(current, history, 'active');
  assert.ok(key);
  assert.equal(contextMeter(current, history)?.percent, 0);
  assert.equal(contextReadKey(current, history, 'other'), undefined);
  assert.equal(contextReadKey(current, { ...history, transcript: undefined }, 'active'), undefined);
  assert.equal(contextReadKey(current, { ...history, contextUsage: undefined }, 'active'), undefined);
  assert.equal(contextReadKey(current, { ...history, transcript: { ...history.transcript!, bindingUnavailable: true } }, 'active'), undefined);
  for (const change of [{ nativeKey: 'another' }, { nativeId: 'different' }, { model: 'chat-v2' }, { id: 'new' }])
    assert.notEqual(contextReadKey({ ...current, ...change }, history, 'active'), key);
  assert.notEqual(contextReadKey(current, { ...history, contextUsage: { contextTokens: 1000, usedTokens: 10 } }, 'active'), key);
});

test('context uses the current verified prompt, never session totals, a stale window, or a different chat', () => {
  const raw = { sessionId: 'native', key: 'key', contextTokens: 2000, totalTokens: 500, totalTokensFresh: true };
  assert.equal(conversationUsage(raw, 'other', 'native'), undefined);
  assert.equal(conversationUsage(raw, 'key', 'different'), undefined);
  assert.deepEqual(conversationUsage({ ...raw, totalTokensFresh: false }, 'key', 'native'), { contextTokens: 2000 });
  assert.deepEqual(conversationUsage({ ...raw, totalTokens: -1 }, 'key', 'native'), { contextTokens: 2000 });
  const history = { conversationId: chat.id, nativeId: 'native', contextUsage: conversationUsage(raw, 'key', 'native') } as ConversationHistory;
  assert.deepEqual(contextMeter(chat, history), { limit: 2000, used: 500, left: 1500, percent: 25 });
  assert.equal(contextMeter(chat, history, false), undefined);
  assert.equal(contextMeter(chat, { ...history, conversationId: 'other' }), undefined);
  assert.equal(contextMeter({ ...chat, nativeId: 'new' }, history), undefined);
  assert.deepEqual(contextMeter(chat, { ...history, contextUsage: { contextTokens: 2000 } }), { limit: 2000 });
});

test('allowances stay associated with the correct account and window, even during an outage or preference change', () => {
  const account = (id: string, usedPercent: number): ChatGptAccount => ({
    profileId: id, label: id, health: 'ready', cooldownUntil: null, expiresAt: null,
    usage: { state: 'ready', checkedAt: 1000, reportedAt: 500, windows: [{ label: '168h', usedPercent, resetAt: null }], plan: null, credits: null }
  });
  const one = account('one', 20), two = account('two', 60);
  const status: ChatGptAccountStatus = { state: 'available', emails: [], profileCount: 2, message: '', accounts: [one, two], order: ['two','one'] };
  assert.deepEqual(usageSummary(status, false).map(x => [x.index, x.account, x.left]), [[1,'two',40],[2,'one',80]]);
  assert.deepEqual(usageSummary(status, true), []);
  status.preferredProfileId = 'one';
  assert.equal(usageSummary(status, false)[0].left, 80);
  assert.deepEqual(usageSummary(status, false, 'missing'), []);
  one.usage.windows.push({ label: '5h', usedPercent: 100, resetAt: null });
  assert.deepEqual(usageSummary(status, false).map(x => [x.label, x.left]), [['7d',80],['5h',0]]);
  two.usage.state = 'stale';
  assert.deepEqual(usageSummary(status, false, 'two'), []);
  status.preferredProfileId = null;
  two.usage.state = 'ready';
  two.duplicateOf = one.profileId;
  assert.ok(usageSummary(status, false).every(x => x.account === 'one'));
});

test('the newest available GPT series surfaces automatically, without inventing access or losing an older selection', () => {
  const row = (id: string, available = true): AssistantModel => ({ id, available, name: id, provider: id.split('/')[0] });
  const earlier = row('openai/gpt-5.6-sol'), current = row('openai/gpt-6-astra'), newer = row('openai/gpt-6.1-sol');
  const denied = row('openai/gpt-7', false), other = row('example/gpt-4');
  const rows = [earlier, current, newer, other, denied];
  assert.deepEqual(modelSections(rows), { current: [newer, current, other], earlier: [earlier], unavailable: [denied] });
  assert.equal(modelSections(rows, earlier.id).current[0], earlier);
  assert.deepEqual(modelSections([earlier, denied]).current, [earlier]);
  assert.equal(modelSections([...rows, row('openai/gpt-6.3-astra')]).current[0].name, 'openai/gpt-6.3-astra');
  assert.equal(rows[0], earlier);
});

test('speech discovery distinguishes a browser session from a fallback transcription service', () => {
  const browser = { id: 'openai', configured: true, supportsBrowserSession: true, transports: ['webrtc'], models: ['gpt-realtime-2.1'] };
  const transcription = { activeProvider: 'chosen', providers: [{ id: 'other', configured: true }, { id: 'chosen', configured: true }] };
  assert.equal(dictationRoute({ realtime: { providers: [browser] }, transcription }), 'browser:openai');
  assert.equal(dictationRoute({ transcription }), 'relay:chosen');
  assert.equal(dictationRoute({ realtime: { providers: [{ ...browser, models: [] }] }, transcription }), undefined);
  assert.equal(dictationRoute({}), undefined);
});
