import { keepPreparedView, readPreparedView } from './prepared-views';
import { studioRead } from './studio-read';
import { LoadingRing } from './ModuleLoading';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import {
  questCommandSchema,
  type QuestCommand,
  type ProfileProgress,
  type PersonalQuestProgress,
  type PeriodQuest,
} from '../../../packages/domain/profile-progression';
import { ApiError, request } from './api';
import { ProfileIdentityEditor, type ProfileIdentitySection } from './ProfileIdentityEditor';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { Check, Plus, Target } from './icons';
import { milestoneTask, profileAchievements, progressChange, type StudioBadge } from './profile-achievements';
import { Dialog, Empty } from './ui';
import { ProfileQuestEditor } from './ProfileQuestEditor';
import { retainedWindowId } from './useWorkspace';
import { ProfileStudio } from './ProfileStudio';
import { readProfileViewSlot, type ProfileView } from './profile-view';
import { ProfileWeek, currentProfileWeek } from './ProfileWeek';
import { readProfileSlot, writeProfileSlot } from './profile-kept-state';
import { mayLeaveRecordDrafts, registerRecordDraftNavigation } from './record-draft-navigation';
import './profile.css';

const dateLabel = (day: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00Z`)
  );

function StudioWeek({ progress }: { progress: ProfileProgress }) {
  // Only this week is visible. The rolling seven days also include last week.
  const { start } = currentProfileWeek(progress);
  const week = progress.days.filter(({ day }) => day >= start && day <= progress.today);
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return (
    <span className="studio-week-strip">
      {days.map((label, i) => {
        const entry = week[i];
        return (
          <span key={label} className={entry?.day === progress.today ? 'today' : undefined}>
            {entry && (
              <span className="sr-only">
                {label} {entry.count}.{' '}
              </span>
            )}
            <span aria-hidden="true">{label.slice(0, 2)}</span>
            <b aria-hidden="true" className={entry?.count ? 'credited' : undefined}>
              {entry?.count ?? '–'}
            </b>
          </span>
        );
      })}
    </span>
  );
}

function NextBadge({ next }: { next: ReturnType<typeof profileAchievements>['next'] }) {
  return (
    <span className="studio-next-badge">
      {next ? (
        <>
          Next · <strong>{next.badge.title}</strong> · {next.hint}
        </>
      ) : (
        'All milestones earned. Try a daily or weekly goal.'
      )}
    </span>
  );
}

// Each die has its own silhouette. Both sizes share the same 24-unit engraving.
const marks: Record<string, string> = {
  'first-finish': 'M10 3Q11 11 19 12Q11 13 10 21Q9 13 1 12Q9 11 10 3ZM18 2v5m-2.5-2.5h5M19 17v4m-2-2h4',
  'reliable-finisher': 'M3 20h18M5 16V5l7-2 7 2v11l-7 4zM8.5 11l2.5 2.5 5-5',
  'steady-practice': 'M11 3a9 9 0 1 0 10 11A9 9 0 0 1 11 3ZM18 3v6m-3-3h6M5 17h5m-2 3h5',
  pathfinder: 'M12 1v3m0 16v3M1 12h3m16 0h3M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18ZM16 8l-2 6-6 2 2-6Z',
  'fifty-finishes': 'M7 21h10m-5-6v6M6 3h12v4q0 7-6 8Q6 14 6 7ZM6 5H2q0 6 5 6m11-6h4q0 6-5 6M12 6v4m-2-2h4',
  return: 'M2 16h20M5 19h14M9 22h6M6 16a6 6 0 0 1 12 0M12 2v4M4 6l2 2m14-2-2 2M1 12l2 .5m20-.5-2 .5',
  'daily-two-wins': 'M2 5l4 4 7-7M6 14l5 5L22 8M19 16v6m-3-3h6',
  'weekly-five-wins': 'M2 20l8-15 4 8 3-5 5 12ZM7 11l3 1 3-1M10 5V1h4l-1 2h-3',
  'weekly-active-days': 'M2 17l7-11 6 11 7-11M6 17v4m-2-2h4M16 3v5m-2.5-2.5h5',
};
function Badge({ item, small }: { item: StudioBadge | PeriodQuest; small?: boolean }) {
  const id = item.id.split(':')[0];
  const earned = 'earned' in item ? item.earned : item.complete;
  const count = Math.min(item.target, item.progress);
  return (
    <span
      className={`profile-milestone${small ? '' : ' card'}${earned ? ' is-complete' : ''}`}
      data-mark={id}
    >
      <span className="profile-medal" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="52%"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={marks[id] ?? marks['first-finish']} />
        </svg>
      </span>
      <strong role={small ? undefined : 'heading'} aria-level={small ? undefined : 3}>
        {item.title}
      </strong>
      {!small && (
        <>
          <span>
            {item.description}
            {'bonus' in item && item.bonus && (
              <span className="badge-bonus">
                {earned ? `+${item.bonus} Studio XP` : `Worth ${item.bonus} Studio XP`}
              </span>
            )}
          </span>
          <progress max={item.target} value={count} aria-label={`${item.title} progress`} />
        </>
      )}
      <span className="metadata">{earned ? 'Earned' : `${count} / ${item.target}`}</span>
    </span>
  );
}
export default function ProfilePage({
  announced,
  snapshot,
  refresh,
  editTask,
}: {
  announced?: number;
  snapshot: Snapshot;
  refresh: () => Promise<void>;
  editTask: (task: Entity<Task>) => void;
}) {
  const [confirmed, setProgress] = useState<ProfileProgress | undefined>(() =>
      readPreparedView(snapshot, 'profile/progress')
    ),
    [error, setError] = useState('');
  const progress = confirmed?.epoch === snapshot.epoch ? confirmed : undefined;
  const awards = progress && profileAchievements(progress);
  const latest = progress?.history.entries[0];
  const alive = useRef(true),
    loading = useRef(false);
  const { epoch, deviceId } = snapshot;
  const cursor = useRef(snapshot.cursor);
  cursor.current = snapshot.cursor;
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const data = await studioRead({ epoch, deviceId, cursor: cursor.current });
      if (!alive.current || data.epoch !== epoch) return;
      // Start the next visit at the latest confirmed total, so an old
      // startup value cannot announce the same achievement a second time.
      keepPreparedView({ epoch, deviceId }, 'profile/progress', data);
      setProgress(data);
      setError('');
    } catch (error) {
      if (alive.current) setError(error instanceof Error ? error.message : 'Progress is unavailable.');
    } finally {
      loading.current = false;
    }
  }, [epoch, deviceId]);
  useEffect(() => {
    alive.current = true;
    void load();
    const interval = setInterval(() => {
      if (!document.hidden) void load();
    }, 5000);
    return () => {
      alive.current = false;
      clearInterval(interval);
    };
  }, [load]);
  useEffect(() => {
    void load();
  }, [snapshot.cursor, load]);

  const previousProgress = useRef<ProfileProgress | undefined>(undefined);
  const [notice, setNotice] = useState<{ text: string; completed: boolean }>();
  useEffect(() => {
    const previous = previousProgress.current;
    previousProgress.current = progress;
    if (
      !progress ||
      !previous ||
      progress.epoch !== previous.epoch ||
      progress.earnedXp !== previous.earnedXp ||
      progress.activeDays !== previous.activeDays ||
      progress.imported?.asOf !== previous.imported?.asOf
    )
      setNotice(progress && progressChange(previous, progress));
  }, [progress]);
  // Leave personal quest controls available even when the global receipt
  // already explains this exact change in the task ledger.
  useEffect(() => {
    if (announced !== undefined && announced === progress?.history.total)
      setNotice(current => current?.completed ? current : undefined);
  }, [announced, progress]);
  const [identity, setIdentity] = useState<{ section: ProfileIdentitySection; token: number }>();
  const identityOwner = useRef(identity);
  identityOwner.current = identity;
  const identitySequence = useRef(0),
    profileTrigger = useRef<HTMLButtonElement>(null),
    lookTrigger = useRef<HTMLButtonElement>(null);
  const identityScope = `${snapshot.epoch}:${snapshot.deviceId}`,
    currentIdentityScope = useRef(identityScope);
  currentIdentityScope.current = identityScope;
  const openIdentity = (section: ProfileIdentitySection) => {
    if (mayLeaveRecordDrafts()) {
      const next = { section, token: ++identitySequence.current };
      identityOwner.current = next;
      setIdentity(next);
    }
  };
  const closeIdentity = (token: number) => {
    if (
      identityOwner.current?.token !== token ||
      currentIdentityScope.current !== identityScope ||
      !mayLeaveRecordDrafts()
    )
      return;
    const trigger = identityOwner.current.section === 'identity' ? profileTrigger : lookTrigger;
    identityOwner.current = undefined;
    setIdentity(undefined);
    requestAnimationFrame(() => {
      if (!identityOwner.current && currentIdentityScope.current === identityScope) trigger.current?.focus();
    });
  };
  const [viewSlot, setViewSlot] = useState(() =>
    readProfileViewSlot(
      localStorage,
      `e3:profile-view:${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}`
    )
  );
  const viewOwner = useRef(viewSlot);
  viewOwner.current = viewSlot;
  const { tab, cadence, questFilter } = viewSlot.value;
  const suggestion =
    tab === 'milestones' && !error && progress && awards?.next?.action === 'task'
      ? milestoneTask(snapshot, progress)
      : undefined;
  const retainView = () => {
    if (viewOwner.current.invalid) return true;
    try {
      const kept = writeProfileSlot(localStorage, viewOwner.current, viewOwner.current.value);
      viewOwner.current = kept;
      setViewSlot(kept);
      return true;
    } catch (problem) {
      setOperationError(problem instanceof Error ? problem.message : 'Keep this Profile view open.');
      return false;
    }
  };
  useEffect(() => {
    const unregister = registerRecordDraftNavigation(retainView);
    const leave = (event: BeforeUnloadEvent) => {
      if (!retainView()) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    if (typeof window !== 'undefined') window.addEventListener('beforeunload', leave);
    return () => {
      unregister();
      if (typeof window !== 'undefined') window.removeEventListener('beforeunload', leave);
    };
  }, []);
  const changeView = (patch: Partial<ProfileView>) => {
    if (!mayLeaveRecordDrafts()) return false;
    try {
      const kept = writeProfileSlot(localStorage, viewOwner.current, {
        ...viewOwner.current.value,
        ...patch,
      });
      viewOwner.current = kept;
      setViewSlot(kept);
      return true;
    } catch (problem) {
      setOperationError(problem instanceof Error ? problem.message : 'The Profile view could not be kept.');
      return false;
    }
  };
  const viewTabs = useRef<HTMLElement>(null);
  const setTab = (tab: ProfileView['tab']) =>
    changeView({
      tab,
      ...(tab === 'week' && progress && !viewOwner.current.value.week
        ? { week: currentProfileWeek(progress) }
        : {}),
    });
  const setCadence = (cadence: ProfileView['cadence']) => changeView({ cadence });
  const setQuestFilter = (questFilter: ProfileView['questFilter']) =>
    changeView({ questFilter, reviewId: null });
  const writerKey = `e3:profile-writer:${snapshot.deviceId}:${retainedWindowId}`;
  const [writerSlot, setWriterSlot] = useState(() =>
    readProfileSlot(
      localStorage,
      writerKey,
      null as string | null,
      (value): value is string | null =>
        value === null ||
        (typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
    )
  );
  const writerOwner = useRef(writerSlot);
  writerOwner.current = writerSlot;
  const kept = writerSlot.value ?? undefined;
  const [editing, setEditing] = useState<string>();
  const [operationError, setOperationError] = useState('');
  type ArchiveAction = Extract<QuestCommand, { action: 'archive' }>;
  const actionKey = `e3:profile-action:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`;
  const [actionSlot, setActionSlot] = useState(() =>
    readProfileSlot(
      localStorage,
      actionKey,
      null as ArchiveAction | null,
      (value): value is ArchiveAction | null => {
        if (value === null) return true;
        const parsed = questCommandSchema.safeParse(value);
        return parsed.success && parsed.data.action === 'archive' && parsed.data.epoch === snapshot.epoch;
      }
    )
  );
  const actionOwner = useRef(actionSlot);
  actionOwner.current = actionSlot;
  const action = actionSlot.value ?? undefined,
    [busy, setBusy] = useState(false);
  const actionFlight = useRef(false),
    confirmedArchive = useRef<ArchiveAction | undefined>(undefined);
  const keepAction = (next: ArchiveAction | null) => {
    try {
      const saved = writeProfileSlot(localStorage, actionOwner.current, next);
      actionOwner.current = saved;
      setActionSlot(saved);
      return true;
    } catch (problem) {
      setOperationError(problem instanceof Error ? problem.message : 'Keep this original quest action open.');
      return false;
    }
  };
  const profile = snapshot.records?.profile.find((p) => p.id === 'profile:owner');
  const keepWriter = (id: string | null) => {
    try {
      const saved = writeProfileSlot(localStorage, writerOwner.current, id);
      writerOwner.current = saved;
      setWriterSlot(saved);
      return true;
    } catch (problem) {
      setOperationError(problem instanceof Error ? problem.message : 'Keep this quest draft open.');
      return false;
    }
  };
  const openWriter = (id: string) => {
    if (!mayLeaveRecordDrafts()) return;
    if (kept && kept !== id) {
      setOperationError('Resume or explicitly discard the original kept quest before opening another draft.');
      return;
    }
    if (keepWriter(id)) setEditing(id);
  };
  const forgetWriter = () => {
    if (!keepWriter(null)) return false;
    setEditing(undefined);
    return true;
  };
  const updated = async () => {
    await load();
    try {
      await refresh();
    } catch {
      setOperationError('The change was saved. Refresh the workspace to see the latest Tasks.');
    }
  };
  const archive = async (quest?: PersonalQuestProgress) => {
    if (actionFlight.current || !alive.current || actionOwner.current.invalid) return;
    const command =
      actionOwner.current.value ??
      (quest && {
        action: 'archive' as const,
        id: quest.id,
        archived: !quest.archived,
        expectedRevision: quest.revision,
        epoch: snapshot.epoch,
        requestId: crypto.randomUUID(),
      });
    if (!command || !keepAction(command)) return;
    actionFlight.current = true;
    setBusy(true);
    setOperationError('');
    try {
      if (!confirmedArchive.current) {
        const result = await request<PersonalQuestProgress>('profile/quests', command);
        if (!alive.current) return;
        if (
          result.id !== command.id ||
          result.revision !== command.expectedRevision + 1 ||
          result.archived !== command.archived
        )
          throw Error('This response does not confirm the original quest action. Check the same request.');
        confirmedArchive.current = command;
      }
      if (!keepAction(null)) return;
      confirmedArchive.current = undefined;
      await updated();
    } catch (problem) {
      if (!alive.current) return;
      const text = problem instanceof Error ? problem.message : 'The action is unconfirmed.';
      setOperationError(text);
      if (
        !confirmedArchive.current &&
        problem instanceof ApiError &&
        problem.status &&
        problem.status < 500
      ) {
        if (keepAction(null)) {
          setOperationError(text);
          await load();
        }
      }
    } finally {
      actionFlight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const tasks = new Map([...snapshot.tasks, ...(snapshot.trashedTasks ?? [])].map((t) => [t.id, t]));
  const openTask = (id: string) => {
    const task = tasks.get(id);
    if (task && !task.value.trashed && mayLeaveRecordDrafts()) editTask(task);
  };
  const shownQuests =
    progress?.personalQuests.filter((q) =>
      viewSlot.value.reviewId
        ? q.id === viewSlot.value.reviewId
        : questFilter === 'archived'
          ? q.archived
          : !q.archived && q.complete === (questFilter === 'completed')
    ) ?? [];
  return (
    <div className="profile-workspace">
      <section
        className={`card profile-hero${tab === 'studio' ? ' studio-hero' : ''}`}
        aria-label="Your profile and experience"
      >
        <div className="profile-portrait">
          <SquareLynx
            appearance={profile?.value.appearance ?? null}
            size="profile"
            accessibility={{ mode: 'informative', label: `${profile?.value.name || 'Your'} avatar` }}
          />
        </div>
        <div className="profile-identity">
          <span className="eyebrow">My Studio</span>
          <h2>{profile?.value.name || 'Make it yours.'}</h2>
          {profile?.value.position && <p className="profile-position">{profile.value.position}</p>}
          {profile?.value.about && profile.value.about !== 'Isolated pixel navigation preview.' && (
            <p className="profile-about">{profile.value.about}</p>
          )}
          <div className="profile-identity-entry">
            <button ref={profileTrigger} onClick={() => openIdentity('identity')}>
              Edit Profile
            </button>
            <button ref={lookTrigger} onClick={() => openIdentity('look')}>
              Edit Look
            </button>
          </div>
        </div>
        <div className="profile-experience">
          {progress && awards ? (
            <>
              <div className="profile-level">
                <strong>Studio Level {awards.level}</strong>
                <span>{awards.studioXp.toLocaleString()} Studio XP</span>
              </div>
              <progress
                aria-label={`Studio Level ${awards.level} experience`}
                aria-valuetext={`${awards.inLevel} of ${awards.span} XP in this level`}
                max={awards.span}
                value={awards.inLevel}
              />
              <p className="metadata">
                <b>{awards.remaining} XP</b> to level {awards.level + 1}
              </p>
              <details>
                <summary>How Experience Works</summary>
                <div className="profile-stats">
                  <div>
                    <strong>{progress.completedTasks}</strong>
                    <span>{progress.imported ? 'New tasks completed' : 'Tasks completed'}</span>
                  </div>
                  <div>
                    <strong>{progress.activeDays}</strong>
                    <span>{progress.imported ? 'New days with a finish' : 'Days with a finish'}</span>
                  </div>
                  <div>
                    <strong>{progress.personalQuests.filter((q) => q.complete).length}</strong>
                    <span>Quests finished</span>
                  </div>
                </div>
                <p className="studio-xp-math">
                  {progress.imported && `${progress.imported.xp.toLocaleString()} imported + `}
                  {awards.taskXp.toLocaleString()} from Tasks + {awards.bonus} from badges ={' '}
                  <b>{awards.studioXp.toLocaleString()} Studio XP</b>
                </p>
                <p>
                  {awards.inLevel} of {awards.span} XP this level · Level {awards.level + 1} at{' '}
                  {awards.nextLevelXp.toLocaleString()} XP
                </p>
                <p>
                  Base level {progress.level} · {progress.earnedXp.toLocaleString()} XP. Bonuses apply only in Studio.
                </p>
                {!awards.precise && <p>This balance is too large to add badge bonuses accurately.</p>}
                {progress.imported && (
                  <p>
                    {progress.imported.xp.toLocaleString()} XP carried from {progress.imported.source} for{' '}
                    {progress.imported.name} through{' '}
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: 'medium',
                      timeZone: progress.timezone,
                    }).format(new Date(progress.imported.asOf))}
                    . All {progress.imported.eventCount} entries count once. Earlier finishes earn no new XP.
                  </p>
                )}
                <p>
                  Earn 10 XP per new finish, including each routine task. Reopening reverses that credit.
                  Finishing again restores it to the original day.
                </p>
                <p>
                  Bonuses count once while you meet the goal. Corrections or Home Timezone changes can
                  reverse them. Rest days and Trash preserve XP.
                </p>
              </details>
            </>
          ) : (
            <LoadingRing label="Loading earned progress…" />
          )}
        </div>
      </section>
      {viewSlot.invalid && (
        <div className="notice warning" role="alert">
          <p>Your saved Profile view could not be verified. Its original record is preserved.</p>
          <details>
            <summary>Original view record</summary>
            <pre>{viewSlot.original ?? 'Browser storage could not be read.'}</pre>
          </details>
        </div>
      )}
      {error && (
        <div className="notice warning" role="alert">
          <p>
            {error}
            {progress && ' · Showing the last confirmed progress.'}
          </p>
          <button onClick={() => void load()}>Retry Progress</button>
        </div>
      )}
      {(writerSlot.invalid || actionSlot.invalid) && (
        <div className="notice warning" role="alert">
          <p>
            A kept quest draft or action could not be verified. The original browser records are preserved.
          </p>
          <details>
            <summary>Original kept records</summary>
            <pre>
              {[
                writerSlot.invalid ? (writerSlot.original ?? 'Draft index could not be read.') : '',
                actionSlot.invalid ? (actionSlot.original ?? 'Action could not be read.') : '',
              ]
                .filter(Boolean)
                .join('\n')}
            </pre>
          </details>
        </div>
      )}
      {operationError && (
        <div className="notice warning" role="alert">
          <p>{operationError}</p>
          <button onClick={() => setOperationError('')}>Dismiss</button>
        </div>
      )}
      {progress && awards && (
        <>
          <nav ref={viewTabs} className="record-tabs" aria-label="Profile views">
            {(['studio', 'quests', 'week', 'milestones'] as const).map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => {
                if (!setTab(t)) return;
                // On short screens leave room for the selected view beneath the tabs.
                const tabs = viewTabs.current;
                if (tabs && tabs.getBoundingClientRect().bottom > window.innerHeight * 0.55)
                  tabs.scrollIntoView({ block: 'start', inline: 'nearest' });
              }}>
                {t === 'studio'
                  ? 'My Studio'
                  : t === 'quests'
                    ? 'Quests'
                    : t === 'week'
                      ? 'Your Week'
                      : 'Milestones'}
              </button>
            ))}
          </nav>
          {notice && (
            <div className="notice profile-progress-note">
              <p role="status">{notice.text}</p>
              <div className="button-row">
                {notice.completed && (
                  <button
                    onClick={() => changeView({ tab: 'quests', questFilter: 'completed', reviewId: null })}
                  >
                    View Completed Quests
                  </button>
                )}
                <button aria-label="Dismiss progress update" onClick={() => setNotice(undefined)}>
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {tab === 'studio' && (
            <>
              <ProfileStudio
                snapshot={snapshot}
                progress={progress}
                focusedId={viewSlot.value.focusedId}
                focus={(focusedId) => changeView({ focusedId })}
                openTask={(task) => openTask(task.id)}
                resume={!!kept}
                newQuest={() => openWriter(kept ?? crypto.randomUUID())}
                reviewQuest={(reviewId) => changeView({ tab: 'quests', reviewId })}
              />
              <button
                className="card profile-week-entry"
                onClick={() =>
                  changeView({
                    tab: 'week',
                    week: currentProfileWeek(progress),
                    day: null,
                    weekSection: 'week',
                    weekScroll: 0,
                  })
                }
              >
                <strong>Your Week</strong>
                {awards.weekTasks === 0 ? (
                  <span>
                    {progress.completedTasks
                      ? 'Pick up with one new Task. Your earlier finishes still count.'
                      : 'Finish one Task to start your week.'}
                  </span>
                ) : (
                  <span className="studio-counts">
                    <b>{awards.weekTasks}</b> {awards.weekTasks === 1 ? 'Task' : 'Tasks'}{' '}
                    <b>{awards.weekDays}</b> {awards.weekDays === 1 ? 'day' : 'days'}
                  </span>
                )}
                <StudioWeek progress={progress} />
                <span className="metadata">First finishes · {progress.timezone}</span>
              </button>
              <button className="card studio-earned" onClick={() => setTab('milestones')}>
                <strong>
                  Milestones · {awards.earned} of {awards.badges.length}
                </strong>
                <span className="studio-shelf">
                  {awards.shelf.map((item) => (
                    <Badge key={item.id} item={item} small />
                  ))}
                </span>
                <NextBadge next={awards.next} />
              </button>
            </>
          )}
          {tab === 'quests' && (
            <div className="profile-quests-layout">
              <section className="profile-periodic">
                <div className="section-heading">
                  <div>
                    <h2>Daily and Weekly Goals</h2>
                    <p className="metadata">
                      {cadence === 'daily'
                        ? dateLabel(progress.today)
                        : `Week of ${dateLabel(progress.quests.find((q) => q.cadence === 'weekly')!.start)}`}{' '}
                      · {progress.timezone}
                    </p>
                  </div>
                  <div className="button-row">
                    <button aria-pressed={cadence === 'daily'} onClick={() => setCadence('daily')}>
                      Daily
                    </button>
                    <button aria-pressed={cadence === 'weekly'} onClick={() => setCadence('weekly')}>
                      Weekly
                    </button>
                  </div>
                </div>
                <div className="profile-quest-list">
                  {progress.quests
                    .filter((q) => q.cadence === cadence)
                    .map((q) => (
                      <article className={`period-quest${q.complete ? ' is-complete' : ''}`} key={q.id}>
                        <span className="quest-emblem" aria-hidden="true">
                          {q.complete ? <Check size={20} /> : <Target size={20} />}
                        </span>
                        <div className="period-quest-copy">
                          <h3>{q.title}</h3>
                          <p>{q.description}</p>
                        </div>
                        <div className="period-quest-progress">
                          <progress
                            max={q.target}
                            value={Math.min(q.target, q.progress)}
                            aria-label={`${q.title} progress`}
                          />
                          <p className="metadata">
                            {q.complete ? 'Complete' : 'In progress'} · {Math.min(q.target, q.progress)} /{' '}
                            {q.target} {q.unit}
                          </p>
                        </div>
                        {q.taskIds.length > 0 && (
                          <details>
                            <summary>Contributing Tasks</summary>
                            <ul>
                              {q.taskIds.map((id) => (
                                <li key={id}>
                                  <button
                                    className="text-button"
                                    disabled={!tasks.has(id) || tasks.get(id)?.value.trashed}
                                    onClick={() => openTask(id)}
                                  >
                                    {tasks.get(id)?.value.title ?? 'Task unavailable'}
                                    {tasks.get(id)?.value.trashed ? ' · In Trash' : ''}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </article>
                    ))}
                </div>
                <p className="metadata">
                  Goals update as you finish tasks. They reset at midnight or on Monday without penalty.
                </p>
              </section>
              <section className="profile-personal">
                <div className="section-heading">
                  <div>
                    <h2>Personal Quests</h2>
                    <p>Link tasks or create new steps.</p>
                  </div>
                  <button className="primary" onClick={() => openWriter(kept ?? crypto.randomUUID())}>
                    <Plus size={17} />
                    {kept ? 'Resume Quest Draft' : 'New Quest'}
                  </button>
                </div>
                <div className="button-row profile-filter" aria-label="Personal quest filter">
                  {(['active', 'completed', 'archived'] as const).map((f) => (
                    <button key={f} aria-pressed={questFilter === f} onClick={() => setQuestFilter(f)}>
                      {f[0].toUpperCase() + f.slice(1)}
                    </button>
                  ))}
                </div>
                {viewSlot.value.reviewId && (
                  <p className="metadata">
                    Showing the original quest from Studio.{' '}
                    <button
                      className="text-button"
                      onClick={() => changeView({ tab: 'studio', reviewId: null })}
                    >
                      Back to My Studio
                    </button>{' '}
                    <button className="text-button" onClick={() => changeView({ reviewId: null })}>
                      Show All Quests
                    </button>
                  </p>
                )}
                {action && (
                  <div className="notice">
                    <p>A quest action is awaiting confirmation.</p>
                    <button disabled={busy} onClick={() => void archive()}>
                      Check Quest Action
                    </button>
                  </div>
                )}
                {shownQuests.length ? (
                  <div className="profile-personal-grid">
                    {shownQuests.map((q) => (
                      <article key={q.id} className="card personal-quest">
                        <div className="section-heading">
                          <div>
                            <span className="eyebrow">
                              {q.archived ? 'Archived' : q.complete ? 'Completed' : 'Personal quest'}
                            </span>
                            <h3>{q.title}</h3>
                          </div>
                          <span className="quest-count">
                            {q.progress}/{q.steps.length}
                          </span>
                        </div>
                        {q.description && <p className="quest-description">{q.description}</p>}
                        {(q.due || q.projectId) && (
                          <p className="metadata">
                            {q.projectId
                              ? (snapshot.projects.find((p) => p.id === q.projectId)?.value.name ??
                                'Project unavailable')
                              : ''}
                            {q.due
                              ? `${q.projectId ? ' · ' : ''}${q.due < progress.today && !q.complete ? 'Target passed · ' : 'Target · '}${dateLabel(q.due)}`
                              : ''}
                          </p>
                        )}
                        <progress
                          value={q.progress}
                          max={q.steps.length}
                          aria-label={`${q.title} progress`}
                        />
                        <ol className="quest-step-list">
                          {q.stepProgress.map((s, i) => (
                            <li key={s.id}>
                              <span
                                aria-hidden="true"
                                className={`quest-step-number${s.done ? ' is-complete' : ''}`}
                              >
                                {s.done ? <Check size={15} /> : i + 1}
                              </span>
                              <button
                                className="quest-step-link"
                                disabled={s.trashed || s.status === 'missing'}
                                onClick={() => openTask(s.taskId)}
                              >
                                <strong>{s.title}</strong>
                                <span>
                                  {s.status === 'missing'
                                    ? 'Unavailable'
                                    : s.done
                                      ? 'Completed'
                                      : s.status === 'open'
                                        ? 'Ready to begin'
                                        : s.status}
                                  {s.trashed ? ' · In Trash' : ''}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ol>
                        <div className="button-row">
                          {!q.archived && (
                            <button
                              disabled={!!kept && kept !== q.id}
                              title={
                                kept && kept !== q.id
                                  ? 'Resume or discard the kept quest draft first.'
                                  : undefined
                              }
                              onClick={() => openWriter(q.id)}
                            >
                              Edit Quest
                            </button>
                          )}
                          <button
                            disabled={busy || !!action || actionSlot.invalid || kept === q.id}
                            onClick={() => void archive(q)}
                          >
                            {q.archived ? 'Restore Quest' : 'Archive Quest'}
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title={
                      questFilter === 'active'
                        ? 'Give your next goal a home.'
                        : questFilter === 'completed'
                          ? 'Every finish will be kept here.'
                          : 'No archived quests.'
                    }
                  >
                    {questFilter === 'active'
                      ? 'Create a quest with new steps or link work you already have in Tasks.'
                      : questFilter === 'completed'
                        ? 'Finish every linked step to complete a personal quest.'
                        : 'Archived quests keep their steps and earned work.'}
                  </Empty>
                )}
              </section>
            </div>
          )}
          {tab === 'milestones' && (
            <section className="badge-collection">
              <div className="studio-next">
                <div>
                  <h2>
                    Milestones · {awards.earned} of {awards.badges.length}
                  </h2>
                  <NextBadge next={awards.next} />
                </div>
                {suggestion && (
                  <button
                    className="studio-next-task"
                    title={suggestion.value.title}
                    onClick={() => openTask(suggestion.id)}
                  >
                    Open Task
                    <span className="preserve-case">{suggestion.value.title}</span>
                  </button>
                )}
                {awards.next?.action === 'quests' && (
                  <button
                    onClick={() => changeView({ tab: 'quests', reviewId: null, questFilter: 'active' })}
                  >
                    View Quests
                  </button>
                )}
              </div>
              <div className="profile-milestones">
                {awards.gallery.map((item) => (
                  <Badge key={item.id} item={item} />
                ))}
              </div>
              <div className="section-heading">
                <div>
                    <h2>Today and This Week</h2>
                  <p>
                    First finishes in {progress.timezone}. Daily badges reset at midnight, weekly on Monday.
                    No bonus XP.
                  </p>
                </div>
                <div className="button-row">
                  {(['daily', 'weekly'] as const).map((cadence) => (
                    <button
                      key={cadence}
                      onClick={() => changeView({ tab: 'quests', cadence, reviewId: null })}
                    >
                      {cadence === 'daily' ? 'Daily Goals' : 'Weekly Goals'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="profile-milestones">
                {awards.goals.map((item) => (
                  <Badge key={item.id} item={item} />
                ))}
              </div>
            </section>
          )}
          {tab !== 'week' && (
            <div className="profile-history-link">
              {latest ? (
                <div>
                  Latest task {latest.xpDelta > 0 ? 'credit · +' : 'correction · '}
                  {latest.xpDelta} XP
                  <button
                    className="text-button preserve-case"
                    disabled={
                      latest.trashed || !tasks.has(latest.taskId) || tasks.get(latest.taskId)?.value.trashed
                    }
                    onClick={() => openTask(latest.taskId)}
                  >
                    {latest.title}
                    {latest.trashed ? ' · In Trash' : ''}
                  </button>
                </div>
              ) : (
                <span>Finish a new Task to start your history.</span>
              )}
              <button
                className="text-button"
                onClick={() =>
                  changeView({
                    tab: 'week',
                    week: viewOwner.current.value.week ?? currentProfileWeek(progress),
                    weekSection: 'history',
                  })
                }
              >
                See Earned History
              </button>
            </div>
          )}
          <ProfileWeek
            epoch={snapshot.epoch}
            deviceId={snapshot.deviceId}
            progress={progress}
            view={viewSlot.value}
            changeView={changeView}
            captureView={(patch) => {
              if (viewOwner.current.invalid) return;
              const next = { ...viewOwner.current, value: { ...viewOwner.current.value, ...patch } };
              viewOwner.current = next;
              setViewSlot(next);
            }}
            openTask={openTask}
            canOpenTask={(id) => !!tasks.get(id) && !tasks.get(id)!.value.trashed}
            revision={snapshot.cursor}
            active={tab === 'week'}
          />
        </>
      )}
      {identity && (
        <ProfileIdentityEditor
          key={`${identityScope}:${identity.token}`}
          initialSection={identity.section}
          snapshot={snapshot}
          entity={profile}
          refresh={refresh}
          owns={() =>
            identityOwner.current?.token === identity.token && currentIdentityScope.current === identityScope
          }
          close={() => closeIdentity(identity.token)}
        />
      )}
      {editing && (
        <Dialog
          title={
            progress?.personalQuests.some((q) => q.id === editing)
              ? 'Edit personal quest'
              : 'Create a personal quest'
          }
          close={() => {
            if (mayLeaveRecordDrafts()) setEditing(undefined);
          }}
        >
          <ProfileQuestEditor
            key={`${snapshot.epoch}:${snapshot.deviceId}:${editing}`}
            id={editing}
            quest={progress?.personalQuests.find((q) => q.id === editing)}
            snapshot={snapshot}
            saved={async () => {
              forgetWriter();
              await updated();
            }}
            discard={forgetWriter}
          />
        </Dialog>
      )}
    </div>
  );
}
