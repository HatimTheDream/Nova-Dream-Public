import assert from 'node:assert/strict';
import test from 'node:test';
import { taskReward } from '../apps/client/src/task-reward';
import { milestoneTask, profileAchievements, progressChange } from '../apps/client/src/profile-achievements';
import {
  buildProfileProgress,
  type ImportedProgress,
  type PersonalQuest,
} from '../packages/domain/profile-progression';
import type { TaskEvent } from '../packages/domain/tasks';
import { defaultLayout, type Entity, type Task } from '../packages/domain/contracts';

const monday = '2026-10-19T12:00:00Z',
  tuesday = '2026-10-20T12:00:00Z';
function event(taskId: string, revision = 1, at = monday, xpDelta = 10): TaskEvent {
  return {
    id: `${taskId}:${revision}`,
    taskId,
    at,
    from: xpDelta < 0 ? 'done' : 'open',
    to: xpDelta < 0 ? 'open' : 'done',
    xpDelta,
  };
}
function imported(xp: number): ImportedProgress {
  const asOf = '2026-09-01T12:00:00Z';
  return {
    source: 'Nova Dream',
    sourceHash: 'a'.repeat(64),
    profileId: 'one',
    name: 'Owner',
    xp,
    asOf,
    events: [
      {
        id: 'original',
        profileId: 'one',
        sourceType: 'task',
        sourceId: 'legacy',
        amount: 10,
        reason: 'Done',
        createdAt: asOf,
      },
    ],
  };
}
const progress = (events: TaskEvent[], xp?: number, now = tuesday) =>
  buildProfileProgress(
    [],
    events,
    [],
    'UTC',
    Date.parse(now),
    'example',
    xp === undefined ? undefined : imported(xp)
  );

test('the level meter never rounds up before the threshold or adds original import entries twice', () => {
  for (const threshold of [140, 560, 1260, 2240, 3500, 4760, 6020]) {
    const before = progress([], threshold - 1),
      at = progress([], threshold);
    const last = profileAchievements(before);
    assert.equal(last.remaining, 1);
    assert.equal(last.bonus, 0);
    assert.equal(last.inLevel, last.span - 1);
    assert.equal(at.level, before.level + 1);
    assert.equal(profileAchievements(at).inLevel, 0);
    assert.equal(last.taskXp, 0);
    assert.equal(last.earned, 0);
  }
  const p = progress([event('one')], 135),
    a = profileAchievements(p);
  assert.deepEqual(
    [p.earnedXp, p.level, a.inLevel, a.span, a.remaining, a.taskXp],
    [145, 2, 5, 420, 415, 10]
  );
  assert.equal(a.studioXp, 145);
  assert.equal(profileAchievements(progress([event('legacy', 1, monday, 0)], 135)).earned, 0);
});

test('multiple quest links, an archived quest, and duplicate events cannot multiply a single Task credit', () => {
  const task: Entity<Task> = {
    id: 'one',
    revision: 1,
    updatedAt: monday,
    deviceId: 'one',
    value: { title: 'Write', notes: '', status: 'done', planned: '', due: '' },
  };
  const quest: PersonalQuest = {
    id: 'a',
    title: 'Write',
    description: '',
    due: '',
    projectId: null,
    steps: [{ id: 'step', taskId: task.id }],
    revision: 1,
    archived: false,
    createdAt: monday,
    updatedAt: monday,
  };
  const p = buildProfileProgress(
    [task],
    [event(task.id), event(task.id)],
    [quest, { ...quest, id: 'b', archived: true }],
    'UTC',
    Date.parse(tuesday),
    'example'
  );
  const copy = structuredClone(p),
    a = profileAchievements(p);
  assert.equal(a.weekTasks, 1);
  assert.equal(a.taskXp, 10);
  assert.equal(a.earned, 2);
  assert.equal(a.bonus, 0);
  assert.equal(a.studioXp, 10);
  assert.deepEqual(
    a.badges.filter((b) => b.earned).map((b) => b.id),
    ['first-finish', 'pathfinder']
  );
  assert.deepEqual(p, copy);
});

test('undo removes the badge and restoring a finish keeps its original day, even outside the history page', () => {
  const old = '2026-10-11T12:00:00Z';
  const original = event('one', 1, old),
    undone = event('one', 2, monday, -10);
  const removed = profileAchievements(progress([original, undone]));
  assert.equal(removed.earned, 0);
  assert.equal(removed.taskXp, 0);
  const events = Array.from({ length: 541 }, (_, i) =>
    event('one', i + 1, i ? monday : old, i % 2 ? -10 : 10)
  );
  const p = progress(events),
    a = profileAchievements(p);
  assert.equal(p.history.entries.length, 50);
  assert.equal(a.taskXp, 10);
  assert.equal(a.earned, 1);
  assert.equal(a.weekTasks, 0);
  assert.equal(a.weekDays, 0);
  assert.equal(a.bonus, 0);
  assert(!a.goals.some((q) => q.complete));
  assert(!a.badges.find((b) => b.id === 'return')?.earned);
  const back = profileAchievements(progress([...events, event('two', 1, tuesday)]));
  assert(back.badges.find((b) => b.id === 'return')?.earned);
  assert.equal(back.weekTasks, 1);
  assert.equal(back.weekDays, 1);
  assert.equal(back.bonus, 10);
});

test('current goals use Home calendar boundaries, with no loss of lasting credit on Monday', () => {
  const sunday = '2026-03-09T06:59:59Z';
  const ledger = [
    event('a', 1, '2026-03-03T22:00:00Z'),
    event('b', 1, '2026-03-05T22:00:00Z'),
    ...['c', 'd', 'e'].map((id) => event(id, 1, sunday)),
  ];
  const at = (date: string) =>
    profileAchievements(
      buildProfileProgress([], ledger, [], 'America/Los_Angeles', Date.parse(date), 'example')
    );
  const before = at(sunday),
    after = at('2026-03-09T07:00:00Z');
  assert.equal(before.goals.length, 3);
  assert(before.goals.every((q) => q.complete));
  assert(!after.goals.some((q) => q.complete));
  assert.equal(before.weekDays, 3);
  assert.equal(after.weekDays, 0);
  assert.equal(after.weekTasks, 0);
  assert.equal(after.taskXp, 50);
  assert.equal(before.bonus, 20);
  assert.equal(after.bonus, before.bonus);
  assert.deepEqual(before.badges, after.badges);
  assert.equal(new Set(before.shelf.map((b) => b.id)).size, 3);
});

test('notices announce only aggregate confirmed changes within the same imported balance and epoch', () => {
  const p = progress([], 135),
    next = progress([event('a'), event('b')], 135);
  assert.equal(progressChange(undefined, p), undefined);
  assert.equal(progressChange(p, p), undefined);
  assert.equal(progressChange(p, { ...next, epoch: 'new' }), undefined);
  assert.equal(progressChange(p, progress([], 150)), undefined);
  assert.deepEqual(progressChange(p, next), {
    text: 'Task credit +20 XP · Studio Level 2 reached!',
    completed: false,
  });
  assert.equal(progressChange(next, p)?.text, 'Task credit -20 XP');
});

test('a badge can cross a Studio threshold without changing saved or imported XP', () => {
  const first = event('a');
  const second = event('b', 1, tuesday);
  const before = progress([first], 115);
  const after = progress([first, second], 115);
  const original = structuredClone(after);
  const award = profileAchievements(after);
  assert.deepEqual([after.level, after.earnedXp, after.imported?.xp], [1, 135, 115]);
  assert.deepEqual([award.level, award.studioXp, award.inLevel, award.remaining], [2, 145, 5, 415]);
  assert.equal(
    progressChange(before, after)?.text,
    'Task credit +10 XP · Badge bonus +10 XP · Studio Level 2 reached!'
  );
  assert.deepEqual(after, original);

  const undo = event('b', 2, tuesday, -10);
  const removed = progress([first, second, undo], 115);
  assert.equal(profileAchievements(removed).studioXp, 125);
  assert.equal(progressChange(after, removed)?.text, 'Task credit -10 XP · Badge bonus -10 XP');
  const restored = progress([first, second, undo, event('b', 3, tuesday)], 115);
  assert.equal(profileAchievements(restored).studioXp, 145);
  assert.equal(progressChange(after, restored), undefined);
});

test('unique task and day thresholds contribute once even with repeated badge or event rows', () => {
  const events = Array.from({ length: 50 }, (_, index) =>
    event('task:' + index, 1, `2026-10-${10 + (index % 10)}T12:00:00Z`)
  );
  const earned = progress(events);
  const award = profileAchievements(earned);
  assert.equal(award.taskXp, 500);
  assert.equal(award.bonus, 80);
  assert.equal(award.studioXp, 580);
  assert.deepEqual([award.level, award.inLevel, award.span], [3, 20, 700]);
  const repeated = progress([...events, ...events]);
  repeated.milestones.push(...repeated.milestones);
  assert.deepEqual(profileAchievements(repeated), award);
  const duplicate = progress([...events, event('task:49', 2)]);
  assert.equal(profileAchievements(duplicate).bonus, 0);
  const oneDay = profileAchievements(progress(events.map((e) => ({ ...e, at: monday }))));
  assert.equal(oneDay.bonus, 50);
  assert.equal(oneDay.studioXp, 550);
});

test('a fabricated badge, temporary goals and old completions cannot grant a Studio bonus', () => {
  const p = progress([event('old', 1, monday, 0)], 500);
  p.milestones.push({
    id: 'reliable-finisher',
    title: 'Unverified',
    description: '',
    progress: 5,
    target: 5,
    earned: true,
  });
  p.quests = p.quests.map((q) => ({ ...q, complete: true, progress: q.target }));
  const award = profileAchievements(p);
  assert.equal(award.studioXp, 500);
  assert.equal(award.taskXp, 0);
  assert.equal(award.bonus, 0);
});

test('a badge cannot round a maximum imported and earned balance beyond safe arithmetic', () => {
  const p = progress([event('a'), event('b', 1, tuesday)], Number.MAX_SAFE_INTEGER - 20);
  const award = profileAchievements(p);
  assert.equal(award.precise, false);
  assert.equal(award.studioXp, Number.MAX_SAFE_INTEGER);
  assert.equal(award.bonus, 0);
  assert.equal(award.level, p.level);
});

test('milestone guidance follows confirmed first-credit days, corrections and a full collection', () => {
  const start = profileAchievements(progress([], 500));
  assert.equal(start.next?.badge.id, 'first-finish');
  const first = event('a', 1, monday);
  const sameDay = profileAchievements(progress([first], undefined, monday));
  assert.equal(sameDay.next?.badge.id, 'return');
  assert.equal(sameDay.next?.action, 'later');
  const tomorrow = profileAchievements(progress([first]));
  assert.equal(tomorrow.next?.action, 'task');
  assert.equal(tomorrow.next?.badge.id, 'return');
  const events = [first, ...['b', 'c', 'd'].map((id) => event(id, 1, tuesday))];
  const fourth = profileAchievements(progress(events));
  assert.equal(fourth.next?.badge.id, 'reliable-finisher');
  assert.equal(fourth.next?.badge.bonus, 10);
  assert.ok(fourth.shelf.includes(fourth.next!.badge));
  assert.equal(fourth.gallery[0], fourth.next?.badge);
  assert.equal(new Set(fourth.gallery).size, fourth.badges.length);
  const fifth = event('e', 1, tuesday);
  assert.notEqual(profileAchievements(progress([...events, fifth])).next?.badge.id, 'reliable-finisher');
  assert.deepEqual(
    profileAchievements(progress([...events, fifth, event('e', 2, tuesday, -10)])).next,
    fourth.next
  );

  const all = progress(
    Array.from({ length: 50 }, (_, i) => event(String(i), 1, `2026-10-${10 + (i % 10)}T12:00:00Z`))
  );
  assert.equal(profileAchievements(all).next?.action, 'quests');
  const completed = all.milestones.find((m) => m.id === 'pathfinder')!;
  completed.earned = true;
  completed.progress = 1;
  assert.equal(profileAchievements(all).next, undefined);
});

test('task hints follow Today order, skip unavailable and reopened tasks, and decline stale data', () => {
  const p = progress([], 500);
  const now = Date.parse(tuesday);
  const row = (id: string, value: Partial<Task> = {}): Entity<Task> => ({
    id,
    revision: 1,
    deviceId: 'device',
    updatedAt: tuesday,
    value: { title: id, notes: '', status: 'open', planned: '', due: '', ...value },
  });
  const eligible = row('ready', { status: 'active' });
  const ineligible = [
    row('done', { status: 'done' }),
    row('skipped', { status: 'skipped' }),
    row('blocked', { status: 'blocked' }),
    row('waiting', { status: 'waiting' }),
    row('future', { planned: '2026-10-21', status: 'active' }),
    row('trashed', { trashed: true }),
    row('reopened'),
    row('dependency', { dependencies: ['waiting'] }),
  ];
  const snapshot: Parameters<typeof milestoneTask>[0] = {
    epoch: p.epoch,
    layout: {
      id: 'layout',
      revision: 1,
      deviceId: 'device',
      updatedAt: tuesday,
      value: { ...defaultLayout, timezone: p.timezone },
    },
    tasks: [row('imported'), ...ineligible, row('another'), eligible],
    taskState: {
      earnedXp: 0,
      presentation: { reopened: { completedAt: monday } },
      orders: [
        {
          date: p.today,
          timezone: p.timezone,
          revision: 1,
          taskIds: ['imported', ...ineligible.map((task) => task.id), eligible.id, 'another'],
        },
      ],
      events: [...ineligible, eligible, row('another')].map(({ id }) => ({
        ...event(id, 1, monday, 0),
        from: null,
        to: 'open',
      })),
      routineEvents: [],
      occurrences: [],
      focus: [],
    },
  };
  assert.equal(milestoneTask(snapshot, p, now), eligible);
  assert.equal(milestoneTask({ ...snapshot, tasks: [row('imported')] }, p, now), undefined);
  assert.equal(milestoneTask({ ...snapshot, tasks: ineligible }, p, now), undefined);
  assert.equal(milestoneTask({ ...snapshot, epoch: 'other' }, p, now), undefined);
  assert.equal(milestoneTask(snapshot, p, Date.parse(monday)), undefined);
  assert.equal(milestoneTask(snapshot, { ...p, timezone: 'Europe/Paris' }, now), undefined);
  assert.equal(milestoneTask(snapshot, progress([event('one')], 500), now), undefined);
  assert.equal(milestoneTask({ ...snapshot, taskState: undefined }, p, now), undefined);
});

function receipt(credits: TaskEvent[]) {
  return { credits, total: credits.reduce((sum, credit) => sum + credit.xpDelta, 0) };
}

test('finishing, undoing and redoing the fifth task each explain exactly one reversible award', () => {
  const first = Array.from({ length: 4 }, (_, i) => event('task' + i));
  const saved = event('fifth'), undo = event('fifth', 2, monday, -10), redo = event('fifth', 3);
  const a = progress(first), b = progress([...first, saved]);
  const c = progress([...first, saved, undo]), d = progress([...first, saved, undo, redo]);
  const bonus = { total: 20, bonus: 10, changes: ['Reliable finisher'] };
  assert.deepEqual(taskReward(a, b, receipt([saved])), bonus);
  assert.deepEqual(taskReward(b, c, receipt([undo])), {
    total: -20, bonus: -10, changes: ['Reliable finisher · 4/5'],
  });
  assert.deepEqual(taskReward(c, d, receipt([redo])), bonus);
  assert.equal(taskReward(d, d, receipt([redo])), undefined);
});

test('a level and day badge use the actual imported balance and original first-credit day', () => {
  const first = event('a'), second = event('b', 1, tuesday);
  const before = progress([first], 115), after = progress([first, second], 115);
  assert.deepEqual(taskReward(before, after, receipt([second])), {
    total: 20, bonus: 10, changes: ['Back In Motion', 'Level 2'],
  });
  const reopened = event('a', 2, tuesday, -10);
  const again = event('a', 3, tuesday);
  const items = [first, reopened];
  assert.deepEqual(taskReward(progress(items), progress([...items, again]), receipt([again])), {
    total: 10, bonus: 0, changes: ['First finish'],
  });
});

test('equal totals from another device, partial history, changed identity and mixed batches fail closed', () => {
  const first = event('a'), own = event('b', 1, tuesday), other = event('c', 1, tuesday);
  const before = progress([first]), after = progress([first, own]);
  for (const candidate of [
    progress([first, other]),
    progress([first, own, other, event('c', 2, tuesday, -10)]),
    progress([first, own], 0),
    { ...after, timezone: 'Europe/London' },
    { ...after, epoch: 'other' },
    { ...after, activeDays: 3 },
    { ...after, history: { entries: [], total: 2, next: null } },
    { ...after, history: { ...after.history, entries: [after.history.entries[0], after.history.entries[0]] } },
  ]) assert.equal(taskReward(before, candidate, receipt([own])), undefined);
  for (const invalid of [{ ...own, at: monday }, { ...own, taskId: 'a' }, { ...own, id: 'b:3' }])
    assert.equal(taskReward(before, after, receipt([invalid])), undefined);
});

test('a mixed batch can gain a day bonus even when the net task XP is zero', () => {
  const first = [event('a'), event('b')];
  const swap = [event('b', 2, tuesday, -10), event('c', 1, tuesday)];
  assert.deepEqual(taskReward(progress(first), progress([...first, ...swap]), receipt(swap)), {
    total: 10, bonus: 10, changes: ['Back In Motion'],
  });
});

test('an award can use a full ledger beyond the visible history but never guess a missing event', () => {
  const first = Array.from({ length: 49 }, (_, i) => event('task' + i));
  const old = [event('old'), event('old', 2, monday, -10)];
  const final = event('last', 1, tuesday);
  const previous = progress([...first, ...old]);
  const after = progress([...first, ...old, final]);
  assert.deepEqual(taskReward(previous, after, receipt([final])), {
    total: 60, bonus: 50, changes: ['Fifty finishes', 'Back In Motion', 'Level 3'],
  });
  assert.equal(taskReward(progress([]), after, receipt([...first, ...old, final])), undefined);
});
