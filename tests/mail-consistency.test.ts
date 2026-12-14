import test from 'node:test';
import assert from 'node:assert/strict';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import { ComposerMenu } from '../apps/client/src/ComposerMenu';
import {InboxReaderFlag,InboxRowActions,InboxThreadMenu} from '../apps/client/src/dreamclaw/InboxThreadActions';
import {buildReplyRecipients} from '../apps/client/src/dreamclaw/pages/Inbox/inbox-address';

test('the visible reader flag preserves capability and busy guards and dispatches only its supplied action',()=>{
 let calls=0;const props={flagged:false,canModify:true,busy:false,onFlag:()=>{calls++;},className:'reader-action'};
 const enabled=InboxReaderFlag(props);assert.match(renderToStaticMarkup(enabled),/aria-label="Flag Thread"/);
 enabled.props.onClick();assert.equal(calls,1);
 assert.match(renderToStaticMarkup(InboxReaderFlag({...props,canModify:false})),/disabled=""/);
 assert.match(renderToStaticMarkup(InboxReaderFlag({...props,busy:true})),/disabled=""/);
 assert.match(renderToStaticMarkup(InboxReaderFlag({...props,flagged:true})),/aria-pressed="true"/);
 assert.match(renderToStaticMarkup(InboxReaderFlag({...props,flagged:true})),/Remove Flag/);
});
type MenuButton = ReactElement<{ role: string; disabled?: boolean; onClick?: () => void }>;
function rowMenu(changes: Partial<Parameters<typeof InboxRowActions>[0]> = {}) {
  const events: string[] = [];
  const trigger = InboxRowActions({
    label: 'Actions for thread 12', pinned: false, flagged: false, inTrash: false, canModify: true, busy: false,
    onPin: () => events.push('pin'), onFlag: () => events.push('review flag'),
    onDelete: () => events.push('review trash'), onRestore: () => events.push('review restore'),
    ...changes,
  });
  const list = trigger.props.children(() => events.push('close'));
  const controls = Children.toArray(list.props.children as ReactNode).filter(
    (item): item is MenuButton => isValidElement(item) && item.type === 'button');
  assert.equal(list.props.className, 'dc-inbox-action-menu');
  assert.equal(controls.length, 3);
  assert.ok(controls.every(button => button.props.role === 'menuitem'));
  assert.deepEqual(events, []);
  return { trigger, list, controls, events };
}

test('one named menu opens row actions without exposing the reader controls or performing a write', () => {
  const { trigger, list, events } = rowMenu();
  assert.equal(trigger.type, ComposerMenu);
  const html = renderToStaticMarkup(trigger);
  assert.equal((html.match(/<button/g) ?? []).length, 1);
  assert.match(html, /dc-mail-row-actions/);
  assert.match(html, /aria-label="Actions for thread 12"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(renderToStaticMarkup(list), /Reply All|Unsubscribe|Block Future Mail|Checking sender/);
  assert.deepEqual(events, []);
});

test('pinning stays local when the account is read-only or busy, including in Trash', () => {
  for (const guard of [{ canModify: false }, { busy: true }]) {
    for (const inTrash of [false, true]) {
      const { controls: [pin, flag, move], events } = rowMenu({ ...guard, inTrash, pinned: true });
      assert.match(renderToStaticMarkup(pin), /Unpin thread/);
      assert.ok(!pin.props.disabled);
      for (const disabled of [flag, move]) {
        assert.equal(disabled.props.disabled, true);
        assert.equal(disabled.props.onClick, undefined);
      }
      pin.props.onClick!();
      assert.deepEqual(events, ['close', 'pin']);
    }
  }
});

test('each row command closes before handing off only its own action', () => {
  for (const [changes, index, label, action] of [
    [{}, 0, /Pin thread/, 'pin'],
    [{}, 1, /Flag thread/, 'review flag'],
    [{ flagged: true }, 1, /Remove flag/, 'review flag'],
    [{}, 2, /Move To Trash/, 'review trash'],
    [{ inTrash: true }, 2, /Restore To Original Folder/, 'review restore'],
  ] as const) {
    const { controls, events } = rowMenu(changes);
    const item = controls[index];
    assert.match(renderToStaticMarkup(item), label);
    assert.ok(!item.props.disabled);
    item.props.onClick!();
    assert.deepEqual(events, ['close', action]);
  }
  const { controls, events } = rowMenu({ inTrash: true, onRestore: undefined });
  assert.equal(controls[2].props.disabled, true);
  assert.equal(controls[2].props.onClick, undefined);
  assert.deepEqual(events, []);
});
test('Reply and Reply All use the actual participants, exclude connected identities and deduplicate addresses',()=>{
 const own=new Set(['Me@Example.test','alias@example.test']),source={from:'Sender <sender@example.test>',to:'me@example.test, Person <person@example.test>',cc:'person@example.test, second@example.test, alias@example.test'};
 assert.deepEqual(buildReplyRecipients(source,own,false),{to:['sender@example.test'],cc:[]});
 assert.deepEqual(buildReplyRecipients(source,own,true),{to:['sender@example.test'],cc:['person@example.test','second@example.test']});
});
test('replying to your own sent message addresses its original recipients rather than yourself',()=>{
 const own=new Set(['me@example.test']),source={from:'Me <me@example.test>',to:'Client <client@example.test>, me@example.test',cc:'colleague@example.test'};
 assert.deepEqual(buildReplyRecipients(source,own,false),{to:['client@example.test'],cc:[]});
 assert.deepEqual(buildReplyRecipients(source,own,true),{to:['client@example.test'],cc:['colleague@example.test']});
});
test('display-name fragments and unavailable sources never invent a recipient',()=>{
 assert.deepEqual(buildReplyRecipients(null,new Set(),true),{to:[],cc:[]});
 assert.deepEqual(buildReplyRecipients({from:'sender@example.test',to:'"Doe, Jane" <jane@example.test>, Not An Address'},new Set(),true),{to:['sender@example.test'],cc:['jane@example.test']});
 assert.deepEqual(buildReplyRecipients({from:'Not An Address'},new Set(),false),{to:[],cc:[]});
});


test('the reader keeps its own Reply All and original-folder Restore actions', () => {
  const events: string[] = [];
  const menu = InboxThreadMenu({
    pinned: false, flagged: false, canModify: true, busy: false, inTrash: true, canReply: true,
    onPin: assert.fail, onFlag: assert.fail, onDelete: assert.fail, onRestore: () => events.push('restore'),
    unread: false, inInbox: false, onRead: () => events.push('mark unread'), onArchive: assert.fail,
    onReplyAll: () => events.push('reply all'), sender: { loading: false }, onSender: () => assert.fail(),
  });
  assert.match(renderToStaticMarkup(menu), /aria-label="More Actions"/);
  const open = () => menu.props.children(() => events.push('close'));
  const reply = open().props.children[2];
  assert.match(renderToStaticMarkup(reply), /Reply All/);
  reply.props.onClick();
  const restore = open().props.children[3];
  assert.match(renderToStaticMarkup(restore), /Restore To Original Folder/);
  restore.props.onClick();
  const [, , , , mark, archive] = open().props.children;
  assert.match(renderToStaticMarkup(mark), /Mark as unread/);
  mark.props.onClick();
  assert.equal(archive.props.disabled, true);
  assert.equal(archive.props.onClick, undefined);
  assert.deepEqual(events, ['close', 'reply all', 'close', 'restore', 'close', 'mark unread']);
});
