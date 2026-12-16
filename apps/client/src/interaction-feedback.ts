import type { TaskChange, TaskJournal } from './task-actions';

type Choices = Readonly<{ sound: boolean; reduceMotion: boolean }>;
const defaults: Choices = { sound: false, reduceMotion: false };

export function readFeedback(source: string | null): Choices {
  try {
    const parsed = JSON.parse(source ?? 'null');
    if (typeof parsed?.sound === 'boolean' && typeof parsed.reduceMotion === 'boolean') {
      return { sound: parsed.sound, reduceMotion: parsed.reduceMotion };
    }
  } catch { /* Unknown and damaged preferences stay silent. */ }
  return defaults;
}

export function motionPreference() {
  const system = window.matchMedia('(prefers-reduced-motion: reduce)');
  return { get matches() { return system.matches || document.documentElement?.dataset?.novaMotion === 'reduce'; } };
}

export function confirmedCompletion(journal: TaskJournal) {
  if (!journal.notice || journal.error || journal.queue.length || journal.rejected?.length) return 0;
  return journal.undo.filter(({ before, after }) =>
    before.id === after.id && before.revision < after.revision && before.value.status !== 'done' &&
    !before.value.trashed && !after.value.trashed && after.value.status === 'done').length;
}

export function intendsCompletion(changes: TaskChange[]) {
  return changes.some(({ task, value }) => task.revision > 0 && task.value.status !== 'done' &&
    !task.value.trashed && !value.trashed && value.status === 'done');
}

/** Two quiet, short notes. No sample files, network, speech or media permissions. */
export function completionTone(audio: BaseAudioContext) {
  const now = audio.currentTime;
  for (const [pitch, offset, peak] of [[659.26, 0, .038], [987.77, .078, .025]]) {
    const start = now + offset;
    const oscillator = audio.createOscillator(), envelope = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(pitch, start);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(peak, start + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + .188);
    envelope.gain.linearRampToValueAtTime(0, start + .2);
    oscillator.connect(envelope); envelope.connect(audio.destination);
    oscillator.start(start); oscillator.stop(start + .205);
  }
}

type Ticket = { play: () => Promise<boolean>; stop: () => void };
type SoundHost = Pick<AudioContext, 'state' | 'resume' | 'close'>;
type ToneHost = {
  create: () => SoundHost; schedule: (audio: SoundHost) => void; allowed: () => boolean; now: () => number;
};
export function armSound(host: ToneHost): Ticket | undefined {
  // Prepare during the initiating gesture, play only on confirmation.
  // Expire late receipts instead of chiming after the user has moved on.
  let audio: SoundHost, start: number;
  try {
    if (!host.allowed()) return;
    start = host.now();
    audio = host.create();
  } catch { return; }
  let stopped = false, requested = false;
  let cancel!: () => void;
  const cancelled = new Promise<void>(resolve => { cancel = resolve; });
  const stop = () => {
    if (stopped) return;
    stopped = true; clearTimeout(expiry); cancel();
    try { void audio.close().catch(() => {}); } catch { /* Already closed. */ }
  };
  const expiry = setTimeout(stop, 2500);
  let ready: Promise<void>;
  try { ready = audio.state === 'running' ? Promise.resolve() : audio.resume().catch(stop); }
  catch { stop(); return; }
  return { stop, async play() {
    if (requested || stopped) return false;
    requested = true;
    try {
      // A suspended browser can leave resume pending indefinitely.
      await Promise.race([ready, cancelled]);
      if (stopped || audio.state !== 'running' || !host.allowed() || host.now() - start > 2000) { stop(); return false; }
      host.schedule(audio);
      clearTimeout(expiry);
      setTimeout(stop, 340);
      return true;
    } catch { stop(); return false; }
  } };
}

let key = '', choices = defaults, onCall = () => true;
let ticket: Ticket | undefined;
const listeners = new Set<() => void>();
const silence = () => { ticket?.stop(); ticket = undefined; };
function publish(next: Choices) {
  silence();
  choices = next;
  if (document.documentElement?.dataset) {
    if (next.reduceMotion) document.documentElement.dataset.novaMotion = 'reduce';
    else delete document.documentElement.dataset.novaMotion;
  }
  listeners.forEach(listener => listener());
}
function readDevice() {
  try { publish(readFeedback(window.localStorage.getItem(key))); } catch { publish(defaults); }
}

export function bindFeedback(deviceId: string, active: () => boolean, observe: (handler: () => void) => () => void) {
  key = 'e3:feedback:v1:' + deviceId;
  onCall = active;
  readDevice();
  const storage = (e: StorageEvent) => { if (e.key === key || e.key === null) readDevice(); };
  const visibility = () => { if (document.hidden) silence(); };
  const unsubscribe = observe(() => { if (active()) silence(); });
  window.addEventListener('storage', storage);
  window.addEventListener('pagehide', silence);
  window.addEventListener('blur', silence);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener('pagehide', silence);
    window.removeEventListener('blur', silence);
    document.removeEventListener('visibilitychange', visibility);
    unsubscribe();
    key = ''; onCall = () => true;
    publish(defaults);
  };
}

export const feedback = {
  read: () => choices,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  save(next: Choices) {
    if (!key) return false;
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { return false; }
    publish(next);
    return true;
  },
  prepare(preview = false) {
    const scope = key;
    if (!scope || !preview && !choices.sound) return;
    silence();
    ticket = armSound({
      create: () => new AudioContext(),
      schedule: ctx => completionTone(ctx as AudioContext),
      allowed: () => key === scope && (preview || choices.sound) && !onCall() && !document.hidden &&
        document.hasFocus() && !window.speechSynthesis?.speaking,
      now: () => performance.now(),
    });
    return ticket;
  },
};
