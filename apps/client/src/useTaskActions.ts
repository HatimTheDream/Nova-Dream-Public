import { useEffect, useReducer, useRef } from 'react';
import type { Command, Snapshot, Task } from '../../../packages/domain/contracts';
import { commit, readLocal, saveLocal } from './api';
import { confirmedCompletion, feedback, intendsCompletion } from './interaction-feedback';
import { createTaskActions, type TaskChange, type TaskJournal } from './task-actions';
import type { ProfileProgress } from '../../../packages/domain/profile-progression';
import { readPreparedView } from './prepared-views';
import { calendarWindowIdentity } from './calendar-window';

type Engine = ReturnType<typeof createTaskActions>;
type FreshChange = { journal: TaskJournal; deviceId: string; completed?: number; before?: ProfileProgress };

export function useTaskActions(snapshot: Snapshot, refresh: () => Promise<void>) {
  const [, render] = useReducer(value => value + 1, 0), current = useRef({ refresh, epoch: snapshot.epoch }); current.current = { refresh, epoch: snapshot.epoch };
  const owner = useRef<Engine | undefined>(undefined);
  const recent = useRef<FreshChange | undefined>(undefined);
  const opening = useRef<TaskJournal>({ queue: [], undo: [], label: '', error: '', notice: '' });
  useEffect(() => {
    let active = true;
    void calendarWindowIdentity().then(({ id, previous }) => {
      if (!active) return;
      const legacyKey = `e3:task-actions:${snapshot.deviceId}`, key = `${legacyKey}:window:${id}`;
      const initial = readLocal<TaskJournal>(key) ?? (previous ? readLocal<TaskJournal>(`${legacyKey}:window:${previous}`) : undefined) ?? readLocal<TaskJournal>(legacyKey + ':v2');
      const engine = createTaskActions({ epoch: snapshot.epoch, initial, legacy: readLocal<Command[]>(legacyKey),
        persist: value => saveLocal(key, value), commit: command => commit<Task>(command), changed: () => { if (active) render(); },
        refresh: () => current.current.refresh(), epochNow: () => current.current.epoch });
      if (!saveLocal(key, engine.state)) { opening.current = { ...opening.current, error: 'Free browser storage and reopen Tasks before changing saved tasks.' }; render(); return; }
      localStorage.removeItem(legacyKey); localStorage.removeItem(legacyKey + ':v2');
      owner.current = engine; render(); void engine.retry();
    }).catch(() => { opening.current = { ...opening.current, error: 'Task recovery could not open. Reload this window to retry.' }; if (active) render(); });
    return () => { active = false; owner.current = undefined; recent.current = undefined; };
  }, [snapshot.deviceId]);

  // A recovered journal still supports undo. Only a change started in this
  // window has a trustworthy baseline for announcing a new achievement.
  async function perform(start: (engine: Engine) => Promise<boolean>, changes: TaskChange[] = []) {
    const engine = owner.current;
    if (!engine || engine.busy || engine.state.queue.length) return false;
    recent.current = undefined;
    const before = readPreparedView<ProfileProgress>(snapshot, 'profile/progress');
    const completing = intendsCompletion(changes);
    const cue = completing ? feedback.prepare() : undefined;
    let played = false;
    try {
      const saved = await start(engine);
      if (saved && owner.current === engine && !engine.busy && engine.state.notice && current.current.epoch === snapshot.epoch) {
        const completed = completing ? confirmedCompletion(engine.state) : 0;
        recent.current = { journal: engine.state, deviceId: snapshot.deviceId, before, completed };
        if (completed && cue) { played = true; void cue.play(); }
        render();
      }
      return saved;
    } finally { if (!played) cue?.stop(); }
  }

  return {
    get state() { return owner.current?.state ?? opening.current; },
    get busy() { return !owner.current || owner.current.busy; },
    get recent() { return recent.current?.journal === owner.current?.state ? recent.current : undefined; },
    run: (changes: TaskChange[], label: string) => perform(engine => engine.run(changes, label), changes),
    retry: () => owner.current?.retry() ?? Promise.resolve(false),
    undo: () => perform(engine => engine.undo()),
    dismiss() {
      if (!owner.current?.busy) recent.current = undefined;
      owner.current?.dismiss();
    },
  };
}
