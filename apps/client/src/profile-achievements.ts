import {
  progressForXp,
  type Milestone,
  type ProfileProgress,
} from '../../../packages/domain/profile-progression';
import type { Snapshot } from '../../../packages/domain/contracts';
import { dayInZone, sortTasks } from '../../../packages/domain/tasks';
import {
  inTaskDestination,
  taskBlockers,
  taskPresentationContext,
} from '../../../packages/domain/task-presentation';

export type StudioBadge = Milestone & { bonus?: number };

// These are persistent thresholds, never a payment for an action or a weekly reset.
const rewards = [
  { id: 'return', field: 'activeDays', target: 2, bonus: 10 },
  { id: 'reliable-finisher', field: 'completedTasks', target: 5, bonus: 10 },
  { id: 'steady-practice', field: 'activeDays', target: 10, bonus: 20 },
  { id: 'fifty-finishes', field: 'completedTasks', target: 50, bonus: 40 },
] as const;

function nextMilestone(progress: ProfileProgress, badge?: StudioBadge) {
  if (!badge) return;
  const left = badge.target - badge.progress;
  if (badge.id === 'pathfinder')
    return { badge, action: 'quests', hint: 'Complete a personal quest.' } as const;

  if (badge.id === 'steady-practice' || badge.id === 'return') {
    const counted = progress.days.some((day) => day.day === progress.today && day.count > 0);
    const hint =
      left === 1
        ? counted
          ? 'Today counts. Finish a new task on another day.'
          : 'Finish one new task today.'
        : `Finish on ${left} more days, at your own pace.`;
    return { badge, action: counted ? 'later' : 'task', hint } as const;
  }
  const hint =
    badge.id === 'first-finish'
      ? 'Complete your first task.'
      : `Finish ${left} more ${left === 1 ? 'task' : 'tasks'}.`;
  return { badge, action: 'task', hint } as const;
}

function studioShelf(progress: ProfileProgress, badges: StudioBadge[]) {
  const earned = badges.filter((badge) => badge.earned);
  const upcoming = badges
    .filter((badge) => !badge.earned)
    .sort((a, b) => b.progress / b.target - a.progress / a.target || a.target - b.target);

  // Keep the same goal visible on the shelf and at the top of the full collection.
  const shelf = [...earned.slice(-2), ...upcoming, ...earned.slice(0, -2)].slice(0, 3);
  const next = nextMilestone(progress, upcoming[0]);
  const gallery = next ? [next.badge, ...badges.filter((badge) => badge.id !== next.badge.id)] : badges;
  return { shelf, gallery, earned: earned.length, next };
}

// A suggestion opens an existing task. The ledger alone confirms the result.
// Exclude reopened tasks because their next finish restores the original day.
export function milestoneTask(
  snapshot: Pick<Snapshot, 'tasks' | 'taskState' | 'epoch' | 'layout' | 'routines'>,
  progress: ProfileProgress,
  now = Date.now()
) {
  const { taskState, tasks } = snapshot;
  const { today, timezone } = progress;
  if (
    !taskState?.presentation ||
    snapshot.epoch !== progress.epoch ||
    snapshot.layout.value.timezone !== timezone ||
    dayInZone(timezone, now) !== today ||
    taskState.earnedXp !== progress.earnedXp - (progress.imported?.xp ?? 0)
  )
    return;

  const context = taskPresentationContext(taskState, snapshot.routines, now);
  const order = taskState.orders?.find((row) => row.date === today && row.timezone === timezone);
  // A legacy completion may have no timestamp in this workspace. Require a
  // real creation event here. An older task outside the snapshot is omitted
  // from suggestions only, never from the authoritative totals.
  const created = new Set(
    taskState.events.filter((event) => event.from === null && !event.action).map((event) => event.taskId)
  );
  const candidates = tasks.filter(
    (task) =>
      created.has(task.id) &&
      (task.value.status === 'open' || task.value.status === 'active') &&
      !context.presentation[task.id]?.completedAt &&
      !inTaskDestination(task, 'Scheduled', today, timezone, context) &&
      inTaskDestination(task, 'Today', today, timezone, context)
  );
  return sortTasks(candidates, order?.taskIds).find((task) => !taskBlockers(task.value, tasks).length);
}

// The rolling seven days and latest history page are incomplete for lifetime and
// calendar-week counts. Use the server's full first-credit totals instead.
export function profileAchievements(progress: ProfileProgress) {
  const returnBadge: Milestone = {
    id: 'return',
    title: 'Back In Motion',
    description: 'Finish work on two different days, however far apart.',
    target: 2,
    progress: progress.activeDays,
    earned: progress.activeDays >= 2,
  };
  const milestones = [...progress.milestones, returnBadge];
  const byId = new Map<string, StudioBadge>(milestones.map((badge) => [badge.id, badge]));
  const taskXp = progress.earnedXp - (progress.imported?.xp ?? 0);
  let bonus = 0;
  // A badge must agree with the full net credits. Ignore inconsistent and
  // duplicate entries, and never use quest edits or a partial event page.
  if (taskXp === progress.completedTasks * 10 && progress.activeDays <= progress.completedTasks) {
    for (const reward of rewards) {
      const badge = byId.get(reward.id);
      if (badge?.target !== reward.target || badge.progress !== progress[reward.field]) continue;
      byId.set(reward.id, { ...badge, bonus: reward.bonus });
      if (badge.earned && badge.progress >= reward.target) bonus += reward.bonus;
    }
  }
  // The import format permits a saved balance as high as MAX_SAFE_INTEGER.
  // Never round such a balance up or down to fit an additional award.
  const precise = Number.isSafeInteger(progress.earnedXp + bonus);
  if (!precise) bonus = 0;
  const badges = precise ? [...byId.values()] : milestones;
  const goals = progress.quests.filter((quest) => quest.cadence === 'weekly' || quest.target > 1);
  const weekly = goals.filter((quest) => quest.cadence === 'weekly');
  const studioXp = progress.earnedXp + bonus;
  const { level, currentLevelXp, nextLevelXp } = progressForXp(studioXp);

  return {
    badges,
    goals,
    ...studioShelf(progress, badges),
    weekTasks: weekly.find((quest) => quest.unit === 'Tasks')?.progress,
    weekDays: weekly.find((quest) => quest.unit === 'days')?.progress,
    taskXp,
    bonus,
    precise,
    studioXp,
    level,
    nextLevelXp,
    inLevel: studioXp - currentLevelXp,
    span: nextLevelXp - currentLevelXp,
    remaining: nextLevelXp - studioXp,
  };
}

export function progressChange(previous: ProfileProgress | undefined, current: ProfileProgress) {
  if (!previous || previous.epoch !== current.epoch) return;
  if (previous.imported?.asOf !== current.imported?.asOf || previous.imported?.xp !== current.imported?.xp)
    return;

  const before = profileAchievements(previous);
  const after = profileAchievements(current);
  const delta = after.taskXp - before.taskXp;
  const bonus = after.bonus - before.bonus;
  if (!delta && !bonus) return;

  const parts: string[] = [];
  if (delta) parts.push(`Task credit ${delta > 0 ? '+' : ''}${delta} XP`);
  if (bonus) parts.push(`Badge bonus ${bonus > 0 ? '+' : ''}${bonus} XP`);
  if (after.level > before.level) parts.push(`Studio Level ${after.level} reached!`);
  const completed =
    delta > 0 &&
    current.personalQuests.some(
      (quest) =>
        !quest.archived &&
        quest.complete &&
        previous.personalQuests.some((prior) => prior.id === quest.id && !prior.complete)
    );
  return {
    text: parts.join(' · '),
    completed,
  };
}
