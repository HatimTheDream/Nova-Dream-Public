import test from 'node:test';
import assert from 'node:assert/strict';
import type { AssistantModel, ContextManifest } from '../packages/domain/assistant.js';
import type { Attachment } from '../packages/domain/contracts.js';
import { effortPreference, nativeThinking, responseEffortLevels, taskEffortDemand, resolveAutoEffort } from '../packages/domain/auto-effort.js';

const context: Pick<ContextManifest, 'attachments' | 'project' | 'workMode'> = { attachments: [], project: null };
const model: AssistantModel = { id: 'test/model', name: 'Test', provider: 'test', available: true, isDefault: true, reasoning: ['low', 'medium', 'high'] };
test('Auto is the sole automatic effort choice without inventing manual capabilities', () => {
  assert.deepEqual(responseEffortLevels(model.reasoning), ['auto', 'low', 'medium', 'high']);
  assert.deepEqual(responseEffortLevels(undefined), ['auto']);
  assert.deepEqual(responseEffortLevels(['default', 'auto', 'low', 'low']), ['auto', 'low']);
  assert.deepEqual(responseEffortLevels(['experimental']), ['auto', 'experimental']);
  assert.equal(nativeThinking('auto'), null); assert.equal(nativeThinking('high'), 'high'); assert.equal(nativeThinking(null), null);
});

test('legacy default preferences become Auto while explicit effort and native receipts retain their meaning', () => {
  for (const value of [null, undefined, '', 'default', 'auto']) assert.equal(effortPreference(value), 'auto');
  assert.equal(effortPreference('high'), 'high');
  assert.equal(effortPreference('experimental'), 'experimental');
  assert.equal(nativeThinking(null), null);
  assert.equal(nativeThinking(undefined), undefined);
});
test('task-aware effort distinguishes straightforward requests, ordinary planning and demanding work', () => {
  assert.equal(taskEffortDemand('Rewrite this sentence more clearly: We will do the thing tomorrow.', context), 'low');
  assert.equal(taskEffortDemand('Help plan a birthday party.', { ...context, workMode: 'plan' }), 'medium');
  assert.equal(taskEffortDemand('Debug intermittent failures and audit the retry behavior.', context), 'high');
  assert.equal(taskEffortDemand('Compare these options.', { ...context, workMode: 'research' }), 'high');
  assert.equal(taskEffortDemand('Update this:\n1. Capture the original\n2. Verify the result\n3. Keep the history', context), 'high');
});
test('plain style and formatting follow-ups stay light without reducing tool or project effort', () => {
  for (const request of ['Make it shorter and more casual.', 'Could you please make this friendlier?', 'Turn that into bullet points.', 'Shorter, please.']) {
    assert.equal(taskEffortDemand(request, context, 'low'), 'low');
    assert.equal(taskEffortDemand(request, context, 'high'), 'medium');
    assert.equal(taskEffortDemand(request, { ...context, project: { id: 'p', name: 'Project', revision: 1, purpose: '' } }, 'low'), 'medium');
    assert.equal(taskEffortDemand(request, { ...context, workMode: 'goal' }, 'low'), 'medium');
  }
  assert.equal(taskEffortDemand('Make it shorter and send it to the team.', context, 'low'), 'medium');
  assert.equal(taskEffortDemand('Make it shorter, then audit it.', context), 'high');
  assert.equal(taskEffortDemand('Put this in a table and update the file.', context), 'medium');
  assert.equal(taskEffortDemand('Continue', context, 'high'), 'high');
});

test('short requests with substantial files or project sources are not classified as easy', () => {
  const file = { size: 50_000 } as Attachment;
  assert.equal(taskEffortDemand('Summarize this.', { ...context, attachments: [file] }), 'high');
  assert.equal(taskEffortDemand('Summarize this.', { ...context, attachments: [{ ...file, size: 20 }] }), 'medium');
  assert.equal(taskEffortDemand('Summarize this.', { ...context, project: { id: 'project:a', revision: 1, name: 'A', purpose: 'source '.repeat(250) } }), 'high');
});
test('continuation inherits captured task demand while a new simple request can use lower effort', () => {
  for (const input of ['Continue', 'Okay, go ahead.', 'Please finish it', 'Implement the plan']) assert.equal(taskEffortDemand(input, context, 'high'), 'high');
  assert.equal(taskEffortDemand('Continue', context), 'medium');
  assert.equal(taskEffortDemand('Define a byte.', context, 'high'), 'low');
});
test('Auto selects supported levels for the captured model and never switches models or guesses capabilities', () => {
  assert.equal(resolveAutoEffort('low', model.id, [model]).level, 'low');
  assert.equal(resolveAutoEffort('high', model.id, [{ ...model, reasoning: ['minimal', 'medium'] }]).level, 'medium');
  assert.equal(resolveAutoEffort('medium', model.id, [{ ...model, reasoning: ['low', 'xhigh'] }]).level, 'xhigh');
  assert.equal(resolveAutoEffort('high', null, [model]).model, model.id);
  const unknown = resolveAutoEffort('high', 'missing/model', [model]);
  assert.equal(unknown.level, null); assert.equal(unknown.model, 'missing/model'); assert.equal(unknown.reason, 'capability-unavailable');
  for (const models of [[], [{ ...model, available: false }], [{ ...model, reasoning: undefined }], [{ ...model, reasoning: ['experimental'] }]]) assert.equal(resolveAutoEffort('high', model.id, models).level, null);
  assert.equal(resolveAutoEffort('high', null, [model], 'missing/effective').level, null);
});
