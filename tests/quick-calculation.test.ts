import test from 'node:test';
import assert from 'node:assert/strict';
import { quickCalculation } from '../packages/domain/quick-calculation.js';
import { taskEffortDemand, resolveAutoEffort } from '../packages/domain/auto-effort.js';
import { assistantPollDelay, awaitingAssistant } from '../apps/client/src/assistant-polling.js';

test('simple expressions give exact decimal results, including grouped and signed operations', () => {
  for (const [input, value] of [
    ['What is 61 + 9?', '70'], ["What's 0.1+0.2", '0.3'], ['How much is 2+3×4?', '14'],
    ['calculate (2 + 3) × 4 =', '20'], ['Compute −3 ÷ .5', '-6'], ['1/3*3', '1'],
    ['30 ÷ 2 ÷ 5', '3'], ['-.5 * -2', '1'], ['1 - (1 + .01)', '-0.01'], ['8 - 3 - 2', '3'],
    ['0/-2', '0'], ['9007199254740991+2', '9007199254740993'],
  ]) assert.deepEqual(quickCalculation(input), { value, approximate: false }, input);
  assert.deepEqual(quickCalculation('2/3'), { value: '0.6666666667', approximate: true });
});

test('drafts, prose, dates, ambiguous strings and unsafe or out-of-range inputs are ignored', () => {
  for (const input of ['', 'hello', '9', '1+', '3(4)', '1 2+3', '2+3.4.5', '1 / (2-2)', '4/0',
    '1/300000000000', '3==3', '(2+3', '2+3)', '7^2', '4%5', 'v2.4.5', '2026-07-14', '3/1/2026',
    '555-123-4567', '1+2\n3+4', 'Show how to add 2+2', '4 + 7 kg', '2+3;throw Error()',
    '99999999999999999-1', '1+'.repeat(13)+'2', '('.repeat(9)+'1+2'+')'.repeat(9), '3+'.repeat(1024)+'1']) {
    assert.equal(quickCalculation(input), undefined, input.slice(0, 48));
  }
});

test('the lowest effort is restricted to independent requests and capabilities declared by the model', () => {
  const context = { project: null, attachments: [] };
  for (const input of ['Hi Nova!', 'thanks', 'What is 6+7?', '3 * 9']) {
    assert.equal(taskEffortDemand(input, context), 'minimal');
    assert.notEqual(taskEffortDemand(input, { ...context, workMode: 'plan' }), 'minimal');
    assert.notEqual(taskEffortDemand(input, { ...context, project: { name: 'Project', id: 'p', revision: 1, purpose: '' } }), 'minimal');
  }
  assert.equal(taskEffortDemand('continue', context, 'minimal'), 'medium');
  assert.equal(taskEffortDemand('What is an HTTP request?', context), 'low');
  assert.notEqual(taskEffortDemand('Hi, check my calendar', context), 'minimal');
  assert.equal(taskEffortDemand('3 + 4', { ...context, workMode: 'research' }), 'high');
  const choose = (reasoning: string[], available = true) => resolveAutoEffort('minimal', null, [{
    id: 'local/model', provider: 'local', name: 'Model', isDefault: true, reasoning, available,
  }]).level;
  assert.equal(choose(['medium', 'off', 'low']), 'off');
  assert.equal(choose(['high', 'minimal']), 'minimal');
  assert.equal(choose(['high', 'low']), 'low');
  assert.equal(choose(['off', 'low'], false), null);
  assert.equal(choose([]), null);
});

test('fast connection checks stop when ready, when hidden or after the bounded startup interval', () => {
  assert.ok(awaitingAssistant({ state: 'connecting', modelAuthReady: false }));
  assert.ok(awaitingAssistant({ state: 'ready', modelAuthReady: false }));
  assert.ok(!awaitingAssistant({ state: 'ready', modelAuthReady: true }));
  assert.equal(assistantPollDelay(true, false, true, 0), 1000);
  assert.equal(assistantPollDelay(false, false, true, 1000), 60000);
  assert.equal(assistantPollDelay(true, false, true, 45000), 15000);
  assert.equal(assistantPollDelay(true, true, false, 500), 1500);
  assert.equal(assistantPollDelay(true, false, false, 500), 15000);
});
