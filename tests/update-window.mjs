// Local, advisory timing only. Never import into an installer or scheduler.
// The input contains estimates and observations, never release credentials.
import { z } from 'zod';

const seconds = z.number().int().nonnegative().max(253402300799);
const duration = z.number().int().min(1).max(86400);
const quiet = z.enum(['quiet','active','unknown']);
const support = z.enum(['confirmed','blocked','unknown']);
const slot = z.object({
  source:z.enum(['calendar','nova','openclaw']),
  start:seconds, end:seconds,
  // Only an explicitly permitted, single occurrence may be considered.
  timing:z.enum(['fixed','unknown','flexible']).default('unknown'),
  permission:z.enum(['once','none']).default('none'),
  finishBy:seconds.optional(),
}).strict().refine(v => v.end > v.start && (v.finishBy === undefined || v.finishBy >= v.end));
const observation = z.object({
  observedAt:seconds, knownUntil:seconds, reviewUntil:seconds,
  operation:z.enum(['none','pending','held','unknown']),
  devices:z.array(quiet).min(1).max(128), allDevicesKnown:z.boolean(),
  work:z.object({voice:quiet,agents:quiet,saves:quiet,backups:quiet,requests:quiet}).strict(),
  checks:z.object({pair:support,plugin:support,capacity:support,recovery:support,unattended:support,
    novaHold:support,openClawHold:support,calendarCoverage:support}).strict(),
  budget:z.object({maintenance:duration,acceptance:duration,restore:duration,restoreCheck:duration,margin:duration}).strict(),
  slots:z.array(slot).max(512),
}).strict();

// Closed start, open end. Overlapping commitments form a single occupied range.
function firstGap(after, until, length, sorted) {
  let next = after;
  for (const item of sorted) {
    if (item.end <= next) continue;
    if (next + length <= item.start) break;
    next = item.end;
  }
  return next + length <= until ? next : undefined;
}

export function assessWindow(value, now) {
  const review = (decision, reasons, timing = {}) => ({authority:'none', decision, reasons, ...timing});
  const parsed = observation.safeParse(value);
  if (!parsed.success || !seconds.safeParse(now).success) return review('unknown',['invalid-observation']);
  const v = parsed.data;
  if (v.operation !== 'none') return review('reconcile',['original-operation']);
  if (v.observedAt > now || now - v.observedAt >= 10) return review('unknown',['stale-observation']);
  const reasons = [];
  if (!v.allDevicesKnown || v.devices.some(device => device !== 'quiet')) reasons.push('devices');
  for (const [name, state] of Object.entries(v.work)) if (state !== 'quiet') reasons.push(name);
  for (const [name, state] of Object.entries(v.checks)) if (state !== 'confirmed') reasons.push(name);
  const length = Object.values(v.budget).reduce((sum, item) => sum + item, 0);
  if (now + length > v.knownUntil) reasons.push('coverage');
  if (now + length >= v.reviewUntil) reasons.push('review-expiry');
  if (reasons.length) return review('wait',reasons,{reservedSeconds:length});

  const limit = Math.min(v.knownUntil, v.reviewUntil - 1, now + 86400);
  const sorted = v.slots.map((entry,index) => ({...entry,index})).sort((a,b) => a.start-b.start || a.end-b.end);
  const timing = start => ({start,end:start+length,reservedSeconds:length});
  const clear = firstGap(now,limit,length,sorted);
  if (clear !== undefined) return review('recheck',[],timing(clear));

  // Prefer any clear interval to moving work. Never move a calendar entry,
  // infer consent from a missed run or propose two shifts for a single gap.
  let suggestion;
  for (const item of sorted) {
    if (item.source === 'calendar' || item.start <= now || item.timing !== 'flexible' ||
      item.permission !== 'once' || item.finishBy === undefined) continue;
    const rest = sorted.filter(other => other.index !== item.index);
    const start = firstGap(now, limit, length, rest);
    if (start === undefined || start >= item.end || start+length <= item.start) continue;
    const cost = item.end - item.start;
    const shifted = firstGap(start+length, Math.min(item.finishBy,limit), cost, rest);
    if (shifted === undefined || shifted <= item.start) continue;
    const delay = shifted - item.start;
    if (!suggestion || delay < suggestion.delay || delay === suggestion.delay && start < suggestion.start) {
      suggestion = {...timing(start),delay,occurrence:item.index,moveTo:shifted,finish:shifted+cost};
    }
  }
  return suggestion ? review('consider-one-deferral',['review-occurrence'],suggestion)
    : review('wait',['protected-time'],{reservedSeconds:length});
}

/** Reproducible invented inputs for the standalone diagnostic. Times use
 * epoch seconds. These budgets are examples and carry no measured claim. */
export function exampleWindow(name, now) {
  const sample = {
    observedAt:now,knownUntil:now+3600,reviewUntil:now+3900,operation:'none',
    devices:['quiet','quiet'],allDevicesKnown:true,
    work:{voice:'quiet',agents:'quiet',saves:'quiet',backups:'quiet',requests:'quiet'},
    checks:{pair:'confirmed',plugin:'confirmed',capacity:'confirmed',recovery:'confirmed',unattended:'confirmed',
      novaHold:'confirmed',openClawHold:'confirmed',calendarCoverage:'confirmed'},
    budget:{maintenance:240,acceptance:180,restore:240,restoreCheck:120,margin:120},
    slots:[{source:'calendar',start:now+480,end:now+960,timing:'fixed'}],
  };
  switch (name) {
    case 'call': sample.work.voice = 'active'; sample.work.agents = 'active'; sample.work.backups = 'active'; break;
    case 'briefing': break;
    case 'uncertain': sample.operation = 'unknown'; break;
    case 'flexible':
      sample.knownUntil = now+1500;
      sample.slots = [{source:'nova',start:now+660,end:now+780,timing:'flexible',permission:'once',finishBy:now+1140},
        {source:'calendar',start:now+1200,end:now+1500,timing:'fixed'}];
      break;
    case 'unqualified': sample.checks.openClawHold = 'unknown'; sample.checks.unattended = 'blocked'; break;
    default: throw Error('Unknown timing example');
  }
  return sample;
}
