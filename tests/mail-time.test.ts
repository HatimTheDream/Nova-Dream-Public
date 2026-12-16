import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMailTime, mailRange } from '../packages/domain/mail-time';
import type { CalendarState } from '../packages/domain/calendar';
import type { AccountsState } from '../packages/domain/accounts';
import type { MailDeliveryReview } from '../packages/domain/mail-delivery';
import { createInboxWriting } from '../apps/client/src/dreamclaw/inbox-writing';
import { canResume, readReply, responseToReview, resumeReplies, sameReply, type ReplyResume } from '../apps/client/src/dreamclaw/reply-resume';
const epoch = crypto.randomUUID(), generation = crypto.randomUUID(), now = Date.parse('2031-06-03T08:00Z');
const slot = { date: '2031-06-04', timezone: 'UTC', start: '13:00', end: '15:00' };
const event = { id: 'a', title: 'Crew call', status: 'confirmed' as const, sourceId: 'local', location: '', notes: '',
  interval: { kind: 'instant' as const, start: slot.date + 'T15:00Z', end: slot.date + 'T16:00Z' } };
const state = (): CalendarState => ({ epoch, deviceId: 'local', eventsLimited: false, events: [event], localEvents: [], sources: [],
  range: mailRange(slot), selection: { showLocal: true, revision: 1, sourceIds: [], showTasks: true }, jobs: [], accountMessages: [] });
test('no calendar promises on partial data, clock changes, stale dates or overlap, including a tentative hold', () => {
  const calendar = state();
  assert.equal(inspectMailTime(slot, calendar, now).next?.title, 'Crew call');
  assert.ok(inspectMailTime(slot, calendar, now).checked);
  const conflict = { ...event, status: 'tentative' as const, interval: { ...event.interval, start: slot.date + 'T14:59Z' } };
  calendar.events.push(conflict);
  assert.deepEqual(inspectMailTime(slot,calendar,now).overlaps, ['Crew call']);
  calendar.events.pop();
  calendar.events.push({ ...event, interval: { kind: 'date', start: slot.date, end: '2031-06-05' } });
  assert.ok(!inspectMailTime(slot, calendar, now).checked);
  calendar.events.pop();
  for (const patch of [{ eventsLimited: true }, { selection: { ...calendar.selection, sourceIds: ['missing'] } }])
    assert.equal(inspectMailTime(slot, { ...calendar, ...patch }, now).checked, undefined);
  const repeated = { ...slot, timezone: 'America/New_York', date: '2031-11-02', start: '01:30' };
  assert.match(inspectMailTime(repeated, { ...calendar, range: mailRange(repeated) }, now).message, /repeats/);
  assert.equal(inspectMailTime(slot, calendar, Date.parse('2031-06-04T14:00Z')).checked, undefined);
});

const pointer: ReplyResume = { epoch, generation, source: { accountId: 'account', provider: 'google', threadId: 'thread' },
  messageId: 'before', subject: 'Reservation', updatedAt: now };
test('one reply body and pointer survive a return and a copied window, and only the same account generation can resume', () => {
  const file = new Map<string, Record<string, string | boolean>>();
  const disk = { read: (key: string) => file.get(key), write: (key: string, value: Record<string, string | boolean>) => { file.set(key, value); return true; } };
  const source = 'reply:gmail:account:thread';
  const store = createInboxWriting('device', 'one', undefined, disk);
  for (const body of ['Can', 'Can I book the studio?']) store.getState().changeReply(source, body, JSON.stringify(pointer));
  const next = createInboxWriting('device','two','one',disk).getState();
  assert.equal(next.fields[JSON.stringify([source,'replyBody'])], 'Can I book the studio?');
  assert.equal(resumeReplies(epoch, next.fields, {}).length, 1);
  assert.equal(resumeReplies('other', next.fields, {}).length, 0);
  assert.equal(sameReply(pointer,readReply(JSON.stringify({ ...pointer, messageId: 'replacement' }))), false);
  const accounts = { accounts: [{ id: 'account', provider: 'google', generation, state: 'connected', capabilities: { mailRead: true } }] } as AccountsState;
  assert.equal(canResume(pointer, accounts), true);
  accounts.accounts[0].generation = 'new';
  assert.equal(canResume(pointer, accounts), false);
});

test('provider acceptance never proves an outcome. A later same-sender response is eligible for owner inspection only', () => {
  const review = { id: 'request', source: { threadId: 'thread', messageId: 'before', from: 'studio@example.test' },
    mode: 'send', state: 'accepted', updatedAt: new Date(now).toISOString(), epoch, generation, accountId: 'account', provider: 'google' } as MailDeliveryReview;
  const incoming = { id: 'after', from: 'studio@example.test', date: new Date(now+60000).toISOString() };
  const eligible = (p = {}, m = {}) => responseToReview(review, { ...pointer, messageId: 'after', ...p }, { ...incoming, ...m }, x => x, new Set());
  assert.equal(eligible(), true);
  for (const change of [{ id: 'before' }, { from: 'someone@example.test' }, { date: review.updatedAt }, { isDraft: true }, { labelIds: ['DRAFT'] }])
    assert.equal(eligible({}, change), false);
  assert.equal(eligible({ generation: 'other' }), false);
  assert.equal(eligible({ source: { ...pointer.source, threadId: 'unrelated' } }), false);
  assert.equal(review.state, 'accepted');
});
