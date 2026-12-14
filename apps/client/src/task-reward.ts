import type { ProfileProgress } from '../../../packages/domain/profile-progression';
import type { TaskEvent } from '../../../packages/domain/tasks';
import type { confirmedCredit } from './confirmed-xp';
import { profileAchievements } from './profile-achievements';

type Credit = NonNullable<ReturnType<typeof confirmedCredit>>;

function sameEntry(a: TaskEvent, b: TaskEvent) {
  return a.id === b.id && a.taskId === b.taskId && a.at === b.at &&
    a.xpDelta === b.xpDelta && a.from === b.from && a.to === b.to && !b.action;
}

// Only an append of precisely these task revisions can explain this change.
// The history page locates the events. Studio's full ledger supplies the totals.
function matchesHistory(before: ProfileProgress, after: ProfileProgress, credit: Credit) {
  const { credits } = credit;
  const page = after.history;
  if (!credits.length || page.total - before.history.total !== credits.length) return false;
  const prior = new Map(before.history.entries.map(entry => [entry.id, entry]));
  const saved = new Map(page.entries.map(entry => [entry.id, entry]));
  if (prior.size !== before.history.entries.length || saved.size !== page.entries.length) return false;
  if (new Set(credits.map(event => event.id)).size !== credits.length) return false;
  for (const event of credits) {
    const entry = saved.get(event.id);
    if (prior.has(event.id) || !entry || !sameEntry(event, entry)) return false;
  }
  return page.entries.every(entry => {
    const previous = prior.get(entry.id);
    return previous ? sameEntry(previous, entry) : credits.some(event => event.id === entry.id);
  });
}

export function taskReward(before: ProfileProgress, after: ProfileProgress, credit: Credit) {
  if (
    before.epoch !== after.epoch || before.timezone !== after.timezone ||
    before.imported?.xp !== after.imported?.xp || before.imported?.asOf !== after.imported?.asOf ||
    after.earnedXp - before.earnedXp !== credit.total || !matchesHistory(before, after, credit)
  ) return;

  const start = profileAchievements(before);
  const end = profileAchievements(after);
  if (!start.precise || !end.precise) return;
  for (const [progress, awards] of [[before, start], [after, end]] as const) {
    if (awards.taskXp !== progress.completedTasks * 10 || progress.activeDays > progress.completedTasks)
      return;
  }

  const changes: string[] = [];
  for (const badge of end.badges) {
    // A personal quest also changes when someone edits its steps.
    if (badge.id === 'pathfinder') continue;
    const previous = start.badges.find(item => item.id === badge.id);
    if (!previous || previous.earned === badge.earned) continue;
    changes.push(badge.earned ? badge.title : badge.title + ' · ' + badge.progress + '/' + badge.target);
  }
  if (start.level !== end.level) changes.push('Level ' + end.level);
  return {
    total: end.studioXp - start.studioXp,
    bonus: end.bonus - start.bonus,
    changes,
  };
}
