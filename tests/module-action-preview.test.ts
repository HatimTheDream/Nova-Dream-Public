import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ModuleAction } from '../packages/domain/module-actions';
import { ModuleActionPreview } from '../apps/client/src/ModuleActionPreview';

function render(patch: Partial<ModuleAction>) {
  const action: ModuleAction = {
    id: 'a', epoch: 'e', operationId: 'op', deviceId: 'd', conversationId: 'c', inputHash: 'hidden-hash',
    title: 'Parent title', state: 'pending', revision: 1, createdAt: '', updatedAt: '', external: false,
    operation: 'settings.save', input: {}, preview: {}, ...patch,
  };
  const html = renderToStaticMarkup(createElement(ModuleActionPreview, { action }));
  assert.doesNotMatch(html, /hidden-|Parent title|<(?:button|input|summary|details|h[1-6])\b/);
  return html;
}

test('shared preferences compare only proposed changes, with ordered module names and exact timezone', () => {
  const html = render({
    input: { value: { widgets: [{ title: 'hidden-personal note' }] } },
    before: { theme: 'system', appIcon: 'cream', nav: ['tasks', 'home'], showCompleted: true, timezone: 'UTC' },
    preview: { theme: 'dark', appIcon: 'cream', nav: ['home', 'tasks'], showCompleted: false,
      timezone: 'America/Los_Angeles', expectedRevision: 2, extra: 'hidden-extra' },
  });
  assert.match(html, /Theme.*Before .*Follow This Device.*aria-hidden="true">→.*After .*Dark/);
  assert.match(html, /Navigation Order.*Tasks · Home.*Home · Tasks.*Show Completed Tasks.*Yes.*No/);
  assert.match(html, /Home Timezone.*UTC.*America\/Los_Angeles/);
  assert.doesNotMatch(html, /App Icon|Cream|Revision|showCompleted/);
});

test('device appearance uses the requested text and never infers an earlier preference', () => {
  const html = render({ operation: 'app.appearance', before: { interfaceFont: 'system' },
    preview: { interfaceFont: 'serif', messageTextSize: 'extra-large' } });
  assert.match(html, /App Font.*System.*Serif.*Message Text Size.*Extra large/);
  assert.equal(html.match(/Before /g)?.length, 1);
  assert.equal(html.match(/After /g)?.length, 2);
  assert.match(render({ before: { theme: 'light' }, preview: { theme: 'light' } }), /No settings would change/);
});

test('layout records preserve widget titles, order, link text and visibility, ignoring object key order', () => {
  const note = { type: 'note', id: 'hidden-note', title: 'Trip', settings: { text: 'Pack <bags>' } };
  const links = { id: 'hidden-links', type: 'links', settings: {
    links: [{ id: 'hidden-link', label: 'Book', url: 'https://example.org/tickets' }] } };
  const html = render({ operation: 'records.save', input: { kind: 'layout' },
    before: { widgets: [note, links] }, preview: { widgets: [links, { ...note, hidden: true }] } });
  assert.match(html, /Trip.*Pack &lt;bags&gt;[\s\S]*Quick Links.*Book.*example.org\/tickets[\s\S]*After [\s\S]*Trip.*Hidden/);
  assert.match(render({ before: { widgets: [note] }, preview: {
    widgets: [{ settings: note.settings, title: 'Trip', id: note.id, type: 'note' }] } }), /No settings would change/);
});

test('mail approval preserves all addresses and untrusted text, without embedding markup or attachment data', () => {
  const message = {
    from: 'me@example.org', to: ['one@example.org', 'two@example.org'], cc: ['cc@example.org'], bcc: ['bcc@example.org'],
    subject: 'Tea & cake', bodyText: 'First\nLast', bodyHtml: '<script>bad()</script>',
    attachments: [{ name: 'menu.pdf', bytes: 17, base64: 'hidden-file', sha256: 'hidden-digest' }],
  };
  const html = render({ operation: 'inbox.compose', external: true, input: { mode: 'send' },
    preview: 'hidden-raw', review: { message, accountEmail: 'sender@example.org' } });
  assert.match(html, /This sends the message below.*sender@example.org.*me@example.org.*one@example.org.*two@example.org/);
  assert.match(html, /Cc.*cc@example.org.*Bcc.*bcc@example.org.*Tea &amp; cake.*First\nLast/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;.*menu.pdf.*17/);
  assert.doesNotMatch(html, /<script>/);
  const sameSender = render({ operation: 'inbox.compose', review: { message, accountEmail: message.from } });
  assert.equal(sameSender.match(/me@example.org/g)?.length, 1);
  assert.match(render({ operation: 'inbox.compose', external: true, input: { mode: 'draft' } }), /saves a draft/);
});

test('mail triage keeps exact target and account labels when no per-message result exists', () => {
  const html = render({ operation: 'inbox.organize', external: true, review: {
    action: 'delete', summary: 'One thread', accountLabels: { 'hidden-account': 'Work' },
    targets: [{ accountId: 'hidden-account', threadId: 'hidden-id', subject: 'Receipts', from: 'Shop',
      messageCount: 2, before: 'Inbox', after: 'Trash', stateFingerprint: 'hidden-state' }],
  } });
  assert.match(html, /connected account.*Move to Trash.*One thread.*Work.*Receipts.*Shop.*2.*Inbox.*Trash/);
});

test('calendar deletion retains the original event, affected series and warnings once', () => {
  const html = render({ operation: 'calendar.provider.save', external: true, review: {
    action: 'delete', target: { scope: 'series', eventId: 'hidden-event' },
    source: { accountLabel: 'Work', name: 'Team' }, before: { title: 'Check-in' },
    attendees: 1, warnings: ['All dates will change.', 'All dates will change.'],
  } });
  assert.match(html, /connected account.*Work.*delete.*Team.*Entire series.*Check-in/);
  assert.match(html, /1 attendee\./);
  assert.equal(html.match(/notify/g)?.length, 1);
  assert.equal(html.match(/All dates/g)?.length, 1);
});

test('ordinary records keep complete content and nested human labels while dropping technical keys', () => {
  const html = render({ operation: 'records.save', before: { title: 'Unchanged' }, preview: {
    title: 'Unchanged', notes: 'x'.repeat(512) + ' ending', contacts: [{ name: 'Sam', id: 'hidden-contact', revision: 3 }],
    contentHash: 'hidden-value', expectedOverrideRevision: 123, count: 0, enabled: false,
  } });
  assert.match(html, / ending.*Contacts.*Sam.*Count.*0.*Enabled.*No/);
  assert.doesNotMatch(html, /Unchanged|Revision/);
});

test('a provider warning that already counts guests appears once and the occurrence scope stays visible', () => {
  const html = render({ operation: 'calendar.provider.save', external: true,
    input: { target: { scope: 'occurrence' } }, review: {
      attendees: 4, warnings: ['The provider may notify 4 existing guests about this change.'],
      value: { title: 'Rescheduled' },
    } });
  assert.equal(html.match(/notify/g)?.length, 1);
  assert.match(html, /4 existing guests.*This occurrence.*Rescheduled/);
});

test('a target-only action keeps its exact references, including order, without internal metadata', () => {
  const browser = render({ operation: 'browser.act', external: true,
    preview: { action: 'close', targetId: 'tab:7', observationId: 'hidden-snapshot' } });
  assert.match(browser, /workspace browser.*close.*Target.*tab:7/);
  const tasks = render({ operation: 'tasks.order', preview: { taskIds: ['task:b', 'task:a'], requestId: 'hidden-request' } });
  assert.match(tasks, /Tasks.*task:b.*task:a/);
});
