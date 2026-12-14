import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { InboxThreadRow } from '../apps/client/src/dreamclaw/pages/Inbox/InboxThreadRow';
import { InboxSelectionActions } from '../apps/client/src/dreamclaw/pages/Inbox/InboxSelectionActions';

test('a row describes its sender and account separately for selection and actions', () => {
  const row = InboxThreadRow({
    thread: { subject: '', messageCount: 3, date: '2026-12-10T08:00:00Z', bucket: 'safe_review' },
    sender: 'Studio', account: 'team@example.test', preview: 'Schedule', density: 'compact',
    selected: true, current: false, reading: false, unread: true,
    onSelect: assert.fail, onOpen: assert.fail,
    actions: { pinned: false, flagged: false, busy: false, canModify: false, inTrash: false,
      onPin: assert.fail, onFlag: assert.fail, onDelete: assert.fail },
  });
  const html = renderToStaticMarkup(row);
  for (const label of ['Select thread (No subject), Studio, team@example.test',
    'Actions for (No subject), Studio, team@example.test', '3 messages', 'Unread', 'Held for safe review']) {
    assert.ok(html.includes('aria-label="' + label + '"'), label);
  }
  assert.equal(html.match(/<button\b/g)?.length, 2);
  assert.equal(html.match(/type="checkbox"/g)?.length, 1);
  assert.match(html, /data-active="true"/);
});

function menu(canModify: boolean, inTrash = false) {
  const events: string[] = [];
  const control = InboxSelectionActions({
    pinned: false, flagged: false, inInbox: !inTrash, inTrash, canModify,
    onPin: () => events.push('pin'), onFlag: () => events.push('flag'),
    onReview: action => events.push(action),
  });
  const items = control.props.children(() => events.push('close')).props.children;
  return { items, events };
}

test('pinning a read-only selection stays local and every provider action is disabled', () => {
  for (const trash of [false, true]) {
    const { items, events } = menu(false, trash);
    items[0].props.onClick();
    assert.deepEqual(events, ['close', 'pin']);
    for (const item of items.slice(1)) {
      assert.equal(item.props.disabled, true);
      assert.equal(item.props.onClick, undefined);
    }
  }
});

test('selection actions close before handing off exactly one review and respect the folder', () => {
  for (const trash of [false, true]) {
    const { items, events } = menu(true, trash);
    const actions = ['pin', 'flag', 'mark-read', 'mark-unread', 'archive', trash ? 'restore' : 'delete'];
    assert.equal(items.length, actions.length);
    for (const [index, action] of actions.entries()) {
      const item = items[index];
      if (trash && action === 'archive') {
        assert.equal(item.props.disabled, true);
        assert.equal(item.props.onClick, undefined);
      } else {
        item.props.onClick();
        assert.deepEqual(events.splice(0), ['close', action]);
      }
    }
  }
});
