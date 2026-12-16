import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { isHistoricalDailyOccurrence } from '../../../packages/domain/task-presentation';
import { stepKey, stepTime } from './step-plan';
import { homeTodayState } from './home-today-state';
import { chooseFocus, progress } from './today-focus';

type Item = Entity<Task>;
export type PlanStep = { text: string; minutes?: number };
type Outline = { title: string; match: RegExp; items: [string, number][] };
export const starterPlans: Outline[] = [
  { title: 'Book An Appointment', match: /\b(appointment|checkup|check-up|reservation|reserve a table)\b/i, items: [
    ['Check the deadline and available times', 5], ['Choose a time and a backup', 5],
    ['Request the appointment', 5], ['Check the confirmation and add it to Calendar', 5],
  ] },
  { title: 'Return An Item', match: /\b(return(?!\s+(?:(?:a|the|my|their)\s+)?call\b)|refund|exchange)\b/i, items: [
    ['Find the receipt and check the return deadline', 5], ['Request a return and save the label or code', 10],
    ['Pack the item and take it to the drop-off point', 30], ['Keep the tracking receipt', 2],
    ['Check that the refund arrived', 5],
  ] },
  { title: 'Prepare For A Meeting', match: /\b(meeting|agenda|check-in|interview|briefing)\b/i, items: [
    ['Write down the decision you need', 5], ['Collect the relevant files and open questions', 10],
    ['Draft the agenda and check attendees', 10], ['Record decisions, owners and due dates', 5],
  ] },
  { title: 'Write And Review', match: /\b(write|outline|essay|article|report|draft|proposal)\b/i, items: [
    ['Identify the reader and the main point', 5], ['Outline the key points and sources', 10],
    ['Write a first draft', 25], ['Check the facts, names and links', 10], ['Read through once and save the final version', 5],
  ] },
  { title: 'Reply And Follow Up', match: /\b(reply|e-?mail|follow[ -]?up|respond)\b/i, items: [
    ['Open the original thread and check the last request', 3],
    ['Write one sentence with the answer or decision you need', 5],
    ['Check the recipients, attachments and any dates', 3],
    ['Review the draft and decide whether to send', 2],
    ['If a reply is needed, keep the task open and link the sent email', 2],
  ] },
  { title: 'Make A Call', match: /\b(call|phone(?!\s+plans?\b))\b/i, items: [
    ['Find the number and check the opening hours', 3], ['Write the question and your preferred outcome', 2],
    ['Make the call and note who answered', 10], ['Save the confirmation or choose when to try again', 3],
  ] },
  { title: 'Plan A Trip', match: /\b(trip|flights?|hotel|travel|itinerary)\b/i, items: [
    ['Confirm the dates, destination and people traveling', 5],
    ['Check travel time against the calendar', 10], ['Compare the total cost and cancellation terms', 15],
    ['Review the selected option and decide whether to book', 5], ['Save confirmations and check arrival times', 5],
  ] },
  { title: 'Study A Topic', match: /\b(study|learn|course|lesson|exam|practice)\b/i, items: [
    ['Write one question you want to be able to answer', 2], ['Choose one source and work through an example', 15],
    ['Close the source and answer the question from memory', 5], ['Check the answer and note what to practice next', 5],
  ] },
  { title: 'Compare Options', match: /\b(research|compare|investigate|choose|evaluate)\b/i, items: [
    ['Write the question and the two criteria that matter most', 5],
    ['Find two credible alternatives and save the source links', 15], ['Check each option against the same criteria', 10],
    ['Write your choice, its trade-offs and one next action', 5],
  ] },
  { title: 'Prepare A Handoff', match: /\b(handoff|hand off|deliver|submit|publish|launch)\b/i, items: [
    ['Find the requested format, destination and deadline', 3], ['Open the latest copy and check what changed', 5],
    ['Check the result against the request and test any links', 10], ['Review what will be shared and with whom', 3],
    ['Confirm delivery or record who still needs to respond', 3],
  ] },
  { title: 'Start A Project', match: /\b(project|prototype|build|develop|design|organize)\b/i, items: [
    ['Describe the smallest result someone could review', 3], ['Gather the source material and identify one blocker', 5],
    ['Make a first working example', 20], ['Check the example against your goal', 5],
    ['Record the next decision and who owns it', 3],
  ] },
];

/** Prefer actual lines over a generic outline. A single sentence in Notes
 * can be background context. Leave it available without assuming it is work. */
export function suggestOutline(value: Task) {
  const notes = uniqueSteps(value, noteSteps(value.notes));
  const explicit = /^(?:[-*+•]|\d+[.)]|\[ \])\s+/m.test(value.notes.trim());
  if (notes.length > 1 || (notes.length && explicit)) return 'notes';
  // The leading action wins over later nouns ("compare phone plans").
  const [match] = starterPlans.map(plan => ({ plan, index: value.title.search(plan.match) }))
    .filter(i => i.index >= 0).sort((a,b) => a.index - b.index);
  return match?.plan.title ?? (notes.length ? 'notes' : '');
}

export function freshOutline(value: Task, name: string): PlanStep[] {
  if (name === 'notes') return uniqueSteps(value, noteSteps(value.notes));
  const seen = new Set(value.checklist?.map(i => stepKey(i.text)));
  return (starterPlans.find(p => p.title === name)?.items ?? []).flatMap(([text, minutes]) =>
    seen.has(stepKey(text)) ? [] : [{ text, minutes }]);
}

export function draftSteps(steps: PlanStep[], includeMinutes: boolean): PlanStep[] {
  return steps.map(s => !includeMinutes || !s.minutes || stepTime(s.text) ? s :
    { ...s, text: `${s.text} (${s.minutes} min)` });
}

/** Preview discrete lines in notes. Never rewrite notes or silently import crossed-off items. */
export function noteSteps(notes: string): PlanStep[] {
  const result: PlanStep[] = [];
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*+•]|\d+[.)])\s+/, '');
    if (!line || /^\[[xX]\]/.test(line)) continue;
    const text = line.replace(/^\[ \]\s*/, '').trim();
    if (!text || text.length > 300) continue;
    const minutes = stepTime(text);
    result.push({ text, ...(minutes ? { minutes } : {}) });
  }
  return result;
}

export function uniqueSteps(value: Task, items: PlanStep[]) {
  const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const seen = new Set(value.checklist?.map(s => key(s.text)));
  return items.filter(item => {
    const id = key(item.text);
    if (!id || seen.has(id)) return false;
    seen.add(id); return true;
  });
}

export function appendPlan(value: Task, selected: PlanStep[], useEstimate: boolean, id = () => crypto.randomUUID()): Partial<Task> {
  const current = value.checklist ?? [], entries = uniqueSteps(value, selected);
  if (!entries.length || current.length + entries.length > 500 || entries.some(s => s.text.length > 300))
    throw Error('Check the selected steps and available space before adding them.');
  const minutes = entries.reduce((n, s) => n + (s.minutes ?? 0), 0);
  const estimate = useEstimate && !value.estimateMinutes && !current.some(s => !s.done) &&
    entries.every(s => s.minutes) && minutes <= 1440;
  return { checklist: [...current, ...entries.map(s => ({ id: id(), text: s.text, done: false }))],
    ...(estimate ? { estimateMinutes: minutes } : {}) };
}

/** Every item that already depends on this one is an invalid prerequisite. */
export function dependencyOptions(id: string, value: Task, tasks: Item[]) {
  const edges = new Map<string, string[]>();
  for (const t of tasks) for (const dependency of t.value.dependencies ?? []) {
    const children = edges.get(dependency) ?? [];
    children.push(t.id); edges.set(dependency, children);
  }
  const exclude = new Set([id]);
  for (const current of exclude) for (const child of edges.get(current) ?? []) exclude.add(child);
  return tasks.filter(t => !t.value.trashed && !exclude.has(t.id) && !value.dependencies?.includes(t.id));
}

export function guidance(value: Task, tasks: Item[]) {
  const prerequisites = (value.dependencies ?? []).map(id => tasks.find(t => t.id === id && !t.value.trashed));
  const blocked = prerequisites.filter(t => t?.value.status !== 'done');
  const waiting = value.status === 'waiting' || value.status === 'blocked';
  const closed = value.status === 'done' || value.status === 'skipped' || !!value.trashed;
  const counts = progress(value);
  const ready = !closed && !blocked.length && !waiting;
  return { ...counts, prerequisites, blocked, waiting, closed, ready };
}
export function projectGuide(snapshot: Snapshot, projectId: string, now: number) {
  const today = homeTodayState(snapshot, now);
  const tasks = snapshot.tasks.filter(t => t.value.projectId === projectId && !t.value.trashed &&
    t.value.status !== 'skipped' && !isHistoricalDailyOccurrence(t, today.context));
  const remaining = tasks.filter(t => t.value.status !== 'done');
  const focus = chooseFocus({ ...today, ready: today.ready.filter(t => t.value.projectId === projectId) }, snapshot, now);
  const totals = remaining.reduce((r,t) => {
    if (t.value.estimateMinutes) r.minutes += t.value.estimateMinutes;
    else r.missing++;
    return r;
  }, { minutes: 0, missing: 0 });
  const waiting = focus.waiting.filter(t => t.value.projectId === projectId);
  return { total: tasks.length, done: tasks.length - remaining.length, remaining, first: focus.first,
    waiting, deferred: focus.deferred, ...totals };
}
