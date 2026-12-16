import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, type Task, type Entity, type Snapshot } from '../packages/domain/contracts';
import type { MailDeliveryReview } from '../packages/domain/mail-delivery';
import type { InboxDeliveryRecord } from '../apps/client/src/dreamclaw/inbox-delivery-journal';
import { acceptedReceipt, canResume, resumeReplies, type ReplyResume } from '../apps/client/src/dreamclaw/reply-resume';
import { homeTodayState } from '../apps/client/src/home-today-state';
import { chooseFocus } from '../apps/client/src/today-focus';
import { readWaits, changeWait, waitScope, waitTiming, linkChoices, followReplies } from '../apps/client/src/reply-wait';
import type { AccountsState } from '../packages/domain/accounts';

const day = '2031-06-03', now = Date.parse(day + 'T08:10Z'), epoch = crypto.randomUUID();
const deviceId = 'sample', receipt = crypto.randomUUID(), generation = crypto.randomUUID();
const pointer: ReplyResume = { epoch, generation, source: { accountId: 'account', provider: 'google', threadId: 'thread' },
  messageId: 'original', subject: 'Studio', updatedAt: now };
const accepted = { epoch, generation, id: receipt, mode: 'send', state: 'accepted', accountId: 'account', provider: 'google',
  source: { messageId: 'original', threadId: 'thread' } } as MailDeliveryReview;
const entity = <T>(id: string, value: T): Entity<T> => ({ id, value, revision: 1, deviceId, updatedAt: new Date(now).toISOString() });
function sample() {
  const task = (id: string, patch: Partial<Task> = {}) => entity<Task>(id, { title: id, notes: '', status: 'open', planned: day, due: '', ...patch });
  const booking = task('booking', { due: day, dueTime: '09:00', estimateMinutes: 3 });
  const shot = task('shot', { status: 'active', estimateMinutes: 25 });
  const s: Snapshot = { epoch, deviceId, tasks: [booking, shot, task('dependent', { dependencies: ['booking'] }),
    task('waiting', { status: 'waiting' }), task('done', { status: 'done' })], drafts: [], projects: [], cursor: 0,
    layout: entity('layout', { ...defaultLayout, timezone: 'UTC' }), capabilities: { assistant: false, voice: false, reason: '' } };
  const today = homeTodayState(s, now);
  const links = changeWait([], receipt, booking)!;
  return { s, booking, shot, today, links, scope: waitScope(s, today) };
}
function shelf(confirmed = false, pending = false, include = true) {
  const key = 'reply:gmail:account:thread';
  const fields = { [JSON.stringify([key,'replyResume'])]: JSON.stringify(pointer),
    [JSON.stringify([key,'replyBody'])]: 'A sample reply', [JSON.stringify([key,'confirmedReply'])]: confirmed ? receipt : '' };
  return resumeReplies(epoch, fields, { [key]: { prepare: { epoch, generation, accountId: 'account' }, review: accepted,
    pending: pending ? 'confirm' : undefined } as InboxDeliveryRecord }, include);
}
test('only an exact known send can move a task out of focus', () => {
  assert.equal(acceptedReceipt(accepted, pointer), receipt);
  for (const change of [{ epoch: 'old' }, { generation: 'old' }, { provider: 'microsoft' }, { accountId: 'elsewhere' },
    { mode: 'draft' }, { state: 'saved' }, { state: 'uncertain' }, { state: 'prepared' }, { id: '' }, { superseded: true },
    { source: undefined }, { source: { messageId: 'other', threadId: 'thread' } }, { source: { threadId: 'other', messageId: 'original' } }])
    assert.equal(acceptedReceipt({ ...accepted, ...change } as MailDeliveryReview, pointer), undefined);
  assert.equal(shelf(false, true)[0].receipt, undefined);
  assert.equal(shelf(false, true)[0].label, 'Check Send Status');
  assert.deepEqual(shelf(true, false, false), []);
});
test('explicit wait brings up the next ready step while preserving the original plan, dependencies and receipt', () => {
  const { s, booking, shot, today, links } = sample();
  const before = JSON.stringify(s);
  assert.deepEqual(linkChoices(today), [booking, shot]);
  assert.equal(chooseFocus(today, s, now).first?.task, booking);
  const a = followReplies(today, now, shelf(), links);
  assert.equal(chooseFocus({ ...today, ready: a.ready }, s, now).first?.task, shot);
  assert.equal(a.linked[0].task, booking);
  assert.equal(a.linked[0].reply.pointer.messageId, 'original');
  assert.equal(a.visible.length, 0);
  assert.equal(a.linked[0].due, Date.parse(day + 'T09:00Z'));
  assert.equal(a.linked[0].checkAt, Date.parse(day + 'T08:45Z'));
  assert.deepEqual(a.ready, [shot]);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(followReplies(today, now, shelf(), changeWait(links, receipt)!).ready, today.ready);
});
test('a close deadline, missing account, pending retry, superseding send or changed task cannot hide an action', () => {
  const { s, booking, today, links } = sample();
  const at = Date.parse(day + 'T08:45Z');
  assert.equal(followReplies(today, at - 1, shelf(), links).linked[0].waiting, true);
  assert.equal(followReplies(today, at, shelf(), links).linked[0].waiting, false);
  const account = { accounts: [{ id: 'account', state: 'connected', provider: 'google', generation: 'changed', capabilities: { mailRead: true } }] } as AccountsState;
  for (const rows of [shelf().filter(i => canResume(i.pointer, account)), shelf(false,true), [{ ...shelf()[0], receipt: crypto.randomUUID() }]])
    assert.deepEqual(followReplies(today, now, rows, links).ready, today.ready);
  booking.revision++;
  const revised = homeTodayState(s, now);
  assert.deepEqual(followReplies(revised, now, shelf(), links).linked, []);
  assert.equal(chooseFocus(revised, s, now).first?.task, booking);
});
test('confirming the reply returns the task for owner review, never completes it', () => {
  const { s, booking, today, links } = sample();
  const a = followReplies(today, now, shelf(true), links);
  assert.equal(a.linked[0].reply.confirmed, true);
  assert.equal(chooseFocus({ ...today, ready: a.ready }, s, now).first?.task, booking);
  assert.equal(booking.value.status, 'open');
  assert.deepEqual(followReplies(today, now, shelf(true), []).visible, []);
});
test('estimates, past dates, unknown times and clock changes protect deadlines', () => {
  const { booking, today } = sample();
  const hold = (patch: Partial<Task>) => waitTiming({ ...booking.value, ...patch }, today, now).hold;
  assert.equal(hold({ estimateMinutes: 60 }), false);
  assert.equal(hold({ dueTime: '' }), true);
  assert.equal(hold({ dueTime: '', due: '2031-06-02' }), false);
  assert.equal(hold({ dueTime: '', timezone: 'America/New_York' }), false);
  assert.equal(hold({ dueTime: '01:30', due: '2031-11-02', timezone: 'America/Los_Angeles' }), false);
  assert.equal(hold({ dueTime: '02:30', due: '2032-03-14', timezone: 'America/Los_Angeles' }), false);
});
test('tab hints are scoped, replace one exact link, contain only references and reject malformed state', () => {
  const { today, s, links, booking, shot, scope } = sample();
  const raw = JSON.stringify({ scope, links });
  assert.deepEqual(readWaits(raw, scope), links);
  assert.deepEqual(Object.keys(links[0]).sort(), ['receipt','revision','taskId']);
  for (const stale of [waitScope({ ...s, epoch: 'other' }, today), waitScope({ ...s, deviceId: 'other' }, today),
    waitScope(s, { ...today, date: '2031-06-04' }), waitScope(s, { ...today, timezone: 'Asia/Tokyo' })])
    assert.deepEqual(readWaits(raw, stale), []);
  const other = crypto.randomUUID();
  for (const bad of [null, '[', raw.repeat(500), JSON.stringify({ scope, links: [...links, ...links] }),
    JSON.stringify({ scope, links: [{ ...links[0], revision: -2 }] }), JSON.stringify({ scope, links: [{ ...links[0], body: 'test' }] })])
    assert.deepEqual(readWaits(bad, scope), []);
  assert.deepEqual(changeWait(links, receipt, booking), links);
  assert.deepEqual(changeWait(links, other, booking), [{ ...links[0], receipt: other }]);
  assert.equal(changeWait(links, other, shot)?.length, 2);
  assert.equal(changeWait(links, '', shot), undefined);
});
