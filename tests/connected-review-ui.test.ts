import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConnectedReviewPanel, ResultDocument } from '../apps/client/src/ConnectedReviewPanel.js';
import { reviewCanBeAccepted } from '../apps/client/src/connected-result-draft.js';
import type { ConnectedResultDetail, ConnectedReviewReport } from '../packages/domain/connected-work.js';
import type { Snapshot } from '../packages/domain/contracts.js';

test('Only an identical first line becomes a heading and the exact document remains selectable', () => {
  const title = 'Workshop Decision';
  for (const newline of ['\n', '\r\n']) {
    const text = title + newline + newline + '  Original copy.  ' + newline + title;
    const html = renderToStaticMarkup(createElement(ResultDocument, { title, text }));
    assert.match(html, /role="heading" aria-level="1">Workshop Decision<\/span>/);
    assert.equal(html.replace(/<[^>]+>/g, ''), text);
  }
  for (const text of ['Workshop Decision today', 'Workshop Decision \nBody', 'workshop decision\nBody', '# Workshop Decision\nBody', 'Opening\nWorkshop Decision', 'Workshop Decision\rBody']) {
    assert.equal(renderToStaticMarkup(createElement(ResultDocument, { title, text })), '<pre>' + text + '</pre>');
  }
});

function render(state: ConnectedResultDetail['review']['state'], options: {
  findings?: ConnectedReviewReport['findings']; available?: boolean; busy?: boolean; solo?: boolean;
} = {}) {
  const detail = {
    attempt: { agentId: 'writer' }, available: true, document: 'Original draft',
    review: { state, available: options.available ?? true,
      attempt: state === 'needed' ? null : { id: 'last', agentName: 'Original Reviewer', result: {} },
      report: options.findings && { summary: 'Original notes', findings: options.findings } },
  } as ConnectedResultDetail;
  const agent = (id: string, archived = false) => ({ id, revision: 1, value: { name: id, archived } });
  const snapshot = { records: { agent: [agent('writer'), agent('archived', true), ...options.solo ? [] : [agent('reviewer')]] } } as Snapshot;
  const unexpected = () => assert.fail('Rendering cannot dispatch work or acknowledge a finding');
  const html = renderToStaticMarkup(createElement(ConnectedReviewPanel, {
    detail, snapshot, busy: !!options.busy, acknowledged: new Set<string>(), acknowledge: unexpected, start: unexpected, check: unexpected,
  }));
  return { html, detail };
}

test('Review state is visible without opening another panel and uncertain work cannot be resubmitted', () => {
  for (const state of ['running', 'unknown'] as const) {
    const { html, detail } = render(state);
    assert.match(html, state === 'running' ? /Review In Progress/ : /Review Status Unknown/);
    assert.equal(html.includes('Check Review Status'), state === 'unknown');
    assert.doesNotMatch(html, /Request Review|Ready To Review|<select/);
    assert.equal(reviewCanBeAccepted(detail, new Set()), false);
  }
  assert.match(render('failed').html, /Review Did Not Finish.*Request Review/);
  assert.match(render('invalid').html, /Unreadable Review.*Request Review/);
});

test('Reviewer choices exclude the writer and archived agents and preserve pending requests', () => {
  const { html } = render('needed');
  assert.match(html, /value="reviewer" selected/);
  assert.doesNotMatch(html, /value="writer"|value="archived"/);
  assert.match(render('needed', { solo: true }).html, /Add an independent reviewer/);
  assert.match(render('needed', { busy: true }).html, /<button[^>]*disabled[^>]*>Request Review/);
});

test('Suggestions require acknowledgement, blocking findings take precedence and lost access hides review data', () => {
  const tip = { id: 'tip', severity: 'advisory', detail: 'Consider a shorter opening.' } as const;
  const block = { id: 'block', severity: 'blocking', detail: 'Check the date.' } as const;
  const clean = render('complete', { findings: [] });
  assert.match(clean.html, /No Open Findings/);
  assert.equal(reviewCanBeAccepted(clean.detail, new Set()), true);
  const advice = render('complete', { findings: [tip] });
  assert.match(advice.html, /One Suggestion.*Original Reviewer.*Original notes.*shorter opening.*checkbox/);
  assert.equal(reviewCanBeAccepted(advice.detail, new Set()), false);
  assert.equal(reviewCanBeAccepted(advice.detail, new Set(['tip'])), true);
  const blocked = render('complete', { findings: [tip, block, { ...tip, id: 'second', detail: 'Add a conclusion.' }] });
  const fields = [...blocked.html.matchAll(/aria-describedby="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(fields).size, 2);
  assert.ok(blocked.html.includes('<p id="' + fields[0] + '">Consider a shorter opening.</p>'));
  assert.ok(blocked.html.includes('<p id="' + fields[1] + '">Add a conclusion.</p>'));
  assert.match(blocked.html, /Changes Required.*Blocking Finding.*Check the date/);
  assert.equal(reviewCanBeAccepted(blocked.detail, new Set(['tip', 'block'])), false);
  const lost = render('complete', { available: false, findings: [tip] });
  assert.match(lost.html, /Review Unavailable/);
  assert.doesNotMatch(lost.html, /Original Reviewer|Original notes|shorter opening|checkbox/);
  assert.equal(reviewCanBeAccepted(lost.detail, new Set(['tip'])), false);
});
