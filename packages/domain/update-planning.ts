import { z } from 'zod';
import { updateCandidateIdSchema as digest, type SoftwareUpdateStatus } from './software-update.js';
import { activityGroups, connectorProfile, type ActivityGroup } from './update-readiness.js';

// All dates and durations use milliseconds. Neither API acquires a hold, verifies
// a signature, reschedules work or grants permission to install.
const day = 86_400_000;
const listed = (version:string|undefined) => !!version && connectorProfile.managed.some(v => v === version);
function runtimeOnly(status:SoftwareUpdateStatus) {
  const {installed, release} = status;
  return release && installed.agent.id === 'openclaw' && installed.agent.state === 'ready' &&
    installed.novaVersion === release.novaVersion && installed.agent.version !== release.agentVersion &&
    listed(installed.agent.version) && listed(release.agentVersion);
}
const last = 253_402_300_799_999;
const time = z.number().int().min(0).max(last);
const duration = z.number().int().min(1).max(day);
const budget = z.strictObject({
  installMs:duration, acceptanceMs:duration, restoreMs:duration, recoveryCheckMs:duration, marginMs:duration,
});
export type UpdateBudget = z.infer<typeof budget>;
function totals(value: UpdateBudget) {
  const ordinaryMs = value.installMs + value.acceptanceMs;
  const rollbackMs = value.restoreMs + value.recoveryCheckMs;
  return { ordinaryMs, rollbackMs, reservedMs:ordinaryMs + rollbackMs + value.marginMs };
}
const interval = z.strictObject({start:time,end:time});
type Interval = z.infer<typeof interval>;
const ordered = (a:Interval, b:Interval) => a.start - b.start || a.end - b.end;
const validInterval = (item:Interval) => item.end > item.start;

// Closed start and open end. Advancing the cursor handles nested overlaps.
function firstGap(after:number, until:number, length:number, sorted:readonly Interval[]) {
  let cursor = after;
  for (const item of sorted) {
    if (item.end <= cursor) continue;
    if (cursor + length <= item.start) break;
    cursor = item.end;
  }
  return cursor + length <= until ? cursor : undefined;
}

// Never display a gap past the last millisecond the full reserve could fit.
function gapExpiresAt(start:number, until:number, length:number, sorted:readonly Interval[]) {
  const next = sorted.find(item => item.start >= start + length);
  return Math.min(until,next?.start ?? until) - length + 1;
}

export type UpdateEstimate = {
  authority:'none'; decision:'unknown'|'reconcile'|'wait'|'review'|'estimate'|'no-offer';
  summary:string; reasons:string[]; activity:ActivityGroup[]; expiresAt?:number;
  reservedMs?:number; ordinaryMs?:number; rollbackMs?:number; start?:number; end?:number;
};
export type EstimateOptions = {
  unresolved?:boolean; budget?:UpdateBudget; coveredUntil?:number; commitments?:readonly Interval[];
};
const groups = z.array(z.enum(['voice','schedules','recovery','connections','agents','messages','changes','unknown'])).max(8);
const uuid = z.uuid().refine(value => value === value.toLowerCase());
const finished = new Set(['completed','restored','failed','cancelled']);

/** Owner-facing timing from an acknowledged service snapshot. No schedule is
 * assumed complete and no duration is derived from a download size or target. */
export function estimateUpdate(status:SoftwareUpdateStatus, now:number, options:EstimateOptions = {}): UpdateEstimate {
  const report = (decision:UpdateEstimate['decision'], reason:string, summary:string):UpdateEstimate =>
    ({authority:'none',decision,reasons:reason ? [reason] : [],summary,activity:[]});
  const { job, release, readiness } = status;
  if (options.unresolved || job && !finished.has(job.state))
    return report('reconcile','original-operation','Check the existing update before planning another.');
  if (!time.safeParse(now).success || status.disconnected || status.error || status.availability === 'error' ||
      status.checkedAt !== undefined && (!time.safeParse(status.checkedAt).success || status.checkedAt > now))
    return report('unknown','disconnected','Refresh the update status before estimating a time.');
  if (job && (!uuid.safeParse(job.id).success || !digest.safeParse(job.candidateId).success ||
      job.releaseId !== undefined && !digest.safeParse(job.releaseId).success ||
      !time.safeParse(job.requestedAt).success || !time.safeParse(job.updatedAt).success ||
      job.requestedAt > job.updatedAt || job.updatedAt > now ||
      job.state === 'completed' && job.candidateId !== status.installed?.candidateId))
    return report('reconcile','changed-operation','Check the result of the last update first.');
  if (status.availability === 'current' && !release)
    return report('no-offer','current','No update is currently offered.');
  if (status.availability !== 'available' || !release)
    return report('unknown','offer','Timing needs a current update offer.');
  if (status.installation?.supported !== true)
    return report('review','unsupported','Managed updates are unavailable here.');
  if (!digest.safeParse(status.installed?.candidateId).success || !digest.safeParse(release.candidateId).success ||
      !digest.safeParse(release.releaseId).success || release.candidateId === status.installed.candidateId && !runtimeOnly(status))
    return report('review','release','Check the exact update and installed version first.');
  if (job?.candidateId === release.candidateId)
    return report('review','prior-result','Review the previous attempt for this version first.');

  const sample = readiness?.activity;
  const parsed = groups.safeParse(sample?.groups);
  if (!sample || !parsed.success || !time.safeParse(sample.observedAt).success || sample.observedAt > now ||
      now >= sample.observedAt + 35_000)
    return report('unknown','activity','Refresh work status before estimating a time.');
  const expiresAt = Math.min(sample.observedAt + 35_000, last);
  const activity = [...new Set([...parsed.data, ...activityGroups(status.blocker ? [status.blocker.code] : [])])];
  if (activity.length)
    return {...report('wait','work','Wait for pending work to clear, then check again.'),activity,expiresAt};
  const measured = budget.safeParse(options.budget);
  if (!measured.success || totals(measured.data).reservedMs > day)
    return {...report('unknown','budget','Timing needs estimates for installation, checks and recovery.'),expiresAt};
  const timing = totals(measured.data);
  const slots = z.array(interval.refine(validInterval)).max(512).safeParse(options.commitments);
  const until = options.coveredUntil;
  if (until === undefined || !time.safeParse(until).success || until <= now || !slots.success)
    return {...report('estimate','coverage','Duration only. Upcoming commitments need a fresh check.'),...timing,expiresAt};
  const start = firstGap(now,Math.min(until,now + day),timing.reservedMs,slots.data.sort(ordered));
  const expiry = Math.min(expiresAt,until);
  if (start === undefined)
    return {...report('wait','protected-time','No gap covers the update and a possible recovery.'),...timing,expiresAt:expiry};
  return {...report('estimate','','Possible gap only. Work and recovery still need checking.'),
    ...timing,start,end:start + timing.reservedMs,expiresAt:Math.min(expiry,gapExpiresAt(start,until,timing.reservedMs,slots.data))};
}

const revision = z.number().int().nonnegative();
const quiet = z.enum(['quiet','active','unknown']);
const support = z.enum(['confirmed','blocked','unknown']);
const agentVersion = z.string().min(1).max(72).regex(/^\d{4}\.\d{1,2}\.\d{1,2}(?:-[A-Za-z0-9.-]+)?$/);
const identity = {epoch:uuid, sourceCandidateId:digest, candidateId:digest, releaseId:digest,
  sourceAgentVersion:agentVersion, agentVersion};
const operation = z.union([
  z.strictObject({state:z.enum(['none','unknown','moved'])}),
  z.strictObject({...identity, id:uuid, revision, state:z.enum([
    'pending','held','interrupted','recovering','completed','restored','failed','cancelled',
  ])}),
]);
const occurrence = {
  id:uuid, revision, source:z.enum(['calendar','nova','openclaw']), start:time, end:time,
};
const slot = z.strictObject({
  ...occurrence, state:z.enum(['scheduled','running','unknown','moved','interrupted']),
  timing:z.enum(['fixed','unknown','flexible']),
  grant:z.strictObject({...occurrence,permission:z.literal('once'),finishBy:time}).optional(),
}).refine(validInterval);
const observation = z.strictObject({
  observedAt:time, revision, coveredUntil:time, operation,
  installed:z.strictObject({epoch:uuid,candidateId:digest,agentVersion}),
  target:z.strictObject({...identity,signature:support,expiresAt:time}),
  authorization:z.strictObject({...identity,optIn:z.boolean(),authorized:support,expiresAt:time}),
  allDevicesKnown:z.boolean(), expectedDevices:z.array(uuid).min(1).max(128),
  devices:z.array(z.strictObject({id:uuid,epoch:uuid,observedAt:time,state:quiet})).min(1).max(128),
  work:z.strictObject({voice:quiet,agents:quiet,saves:quiet,backups:quiet,requests:quiet,urgent:quiet}),
  checks:z.strictObject({
    pair:support,plugin:support,capacity:support,recovery:support,unattended:support,
    novaHold:support,openClawHold:support,calendarCoverage:support,
  }),
  budget, slots:z.array(slot).max(512),
});
export type UpdateObservation = z.infer<typeof observation>;
export type UpdateRehearsal = {
  authority:'none'; decision:'unknown'|'wait'|'reconcile'|'resume-original'|'recorded'|'recheck'|'consider-one-deferral';
  reasons:string[]; expiresAt?:number;
  reservedMs?:number; ordinaryMs?:number; rollbackMs?:number; start?:number; end?:number;
  deferral?:{index:number; source:'nova'|'openclaw'; moveTo:number; finish:number; delayMs:number};
};

function stop(decision:UpdateRehearsal['decision'], ...reasons:string[]):UpdateRehearsal {
  return {authority:'none',decision,reasons};
}
type Identity = Pick<UpdateObservation['target'],keyof typeof identity>;
function sameTarget(a:Identity,b:Identity) {
  return a.epoch === b.epoch && a.sourceCandidateId === b.sourceCandidateId &&
    a.candidateId === b.candidateId && a.releaseId === b.releaseId &&
    a.sourceAgentVersion === b.sourceAgentVersion && a.agentVersion === b.agentVersion;
}

function existing(current:UpdateObservation, prior?:UpdateObservation):UpdateRehearsal | undefined {
  const op = current.operation, old = prior?.operation;
  if (op.state === 'none' && (!old || old.state === 'none')) return;
  const installed = current.installed;
  if (!('id' in op) || !sameTarget(op,current.target) || installed.epoch !== op.epoch ||
      ![op.sourceCandidateId,op.candidateId].includes(installed.candidateId))
    return stop('reconcile','original-operation');
  if (old && old.state !== 'none' && (!('id' in old) || old.id !== op.id || !sameTarget(old,op) ||
      op.revision < old.revision || op.state !== old.state &&
      (op.revision === old.revision || finished.has(old.state) || op.state === 'pending' ||
        op.state === 'held' && old.state !== 'pending')))
    return stop('reconcile','conflicting-operation');
  if (finished.has(op.state)) {
    const target = op.state === 'completed';
    const matches = installed.candidateId === (target ? op.candidateId : op.sourceCandidateId) &&
      installed.agentVersion === (target ? op.agentVersion : op.sourceAgentVersion);
    return matches ? stop('recorded',op.state) : stop('reconcile','unexpected-installation');
  }
  if (!(installed.candidateId === op.candidateId && installed.agentVersion === op.agentVersion) &&
      !(installed.candidateId === op.sourceCandidateId && installed.agentVersion === op.sourceAgentVersion))
    return stop('reconcile','unexpected-installation');
  return op.state === 'pending' ? stop('reconcile','original-operation') : stop('resume-original',op.state);
}

// A newer heartbeat may refresh observation times. The reviewed plan, schedule,
// roster, grants and evidence must still match, independent of input ordering.
function evidence(value:UpdateObservation) {
  const byId = (a:{id:string}, b:{id:string}) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return JSON.stringify({
    ...value, observedAt:0, expectedDevices:[...value.expectedDevices].sort(),
    devices:value.devices.map(({id,epoch,state}) => ({id,epoch,state})).sort(byId),
    slots:[...value.slots].sort(byId),
  });
}
function expired(at:number, now:number) { return at > now || now >= at + 10_000; }

/** Offline rehearsal only. The caller supplies attestations, never credentials.
 * A previous snapshot enables race checks. An elapsed report needs a new plan.
 * Even a successful recheck remains advisory and cannot start maintenance. */
export function rehearseUpdate(input:unknown, now:number, previous?:unknown):UpdateRehearsal {
  const read = observation.safeParse(input);
  const old = previous === undefined ? undefined : observation.safeParse(previous);
  if (!read.success || !time.safeParse(now).success) return stop('unknown','invalid-observation');
  if (old && !old.success) return stop('reconcile','invalid-previous');
  const current = read.data, prior = old?.data;
  if (expired(current.observedAt,now) || prior && current.observedAt < prior.observedAt)
    return stop('unknown','stale-observation');
  const operationReport = existing(current,prior);
  if (operationReport) return {...operationReport,expiresAt:current.observedAt + 10_000};

  const {installed,target,authorization,devices,expectedDevices,slots,coveredUntil} = current;
  if (installed.epoch !== target.epoch || installed.candidateId !== target.sourceCandidateId ||
      installed.agentVersion !== target.sourceAgentVersion)
    return stop('unknown','changed-installation');
  const expected = new Set(expectedDevices);
  if (!current.allDevicesKnown || expected.size !== expectedDevices.length || devices.length !== expected.size ||
      new Set(devices.map(d => d.id)).size !== expected.size || devices.some(d => !expected.has(d.id) || d.epoch !== installed.epoch))
    return stop('unknown','device-roster');
  if (devices.some(d => expired(d.observedAt,now))) return stop('unknown','stale-device');
  if (new Set(slots.map(s => s.id)).size !== slots.length) return stop('unknown','duplicate-occurrence');
  if (slots.some(s => s.state !== 'scheduled' && s.state !== 'running')) return stop('unknown','changed-occurrence');
  if (prior) {
    if (current.work.urgent !== 'quiet') return stop('wait','urgent');
    const seen = new Map(prior.devices.map(d => [d.id,d.observedAt]));
    if (expired(prior.observedAt,now) || prior.devices.some(d => expired(d.observedAt,now)))
      return stop('unknown','expired-report');
    if (evidence(current) !== evidence(prior) || devices.some(d => d.observedAt < seen.get(d.id)!))
      return stop('wait','changed-observation');
  }

  const timing = totals(current.budget);
  if (timing.reservedMs > day) return stop('unknown','budget');
  const expiresAt = Math.min(current.observedAt + 10_000,...devices.map(d => d.observedAt + 10_000),
    target.expiresAt,authorization.expiresAt,coveredUntil);
  const reasons:string[] = [];
  if (target.signature !== 'confirmed' || target.candidateId === target.sourceCandidateId &&
      target.agentVersion === target.sourceAgentVersion) reasons.push('signed-release');
  if (!listed(target.agentVersion) || !listed(target.sourceAgentVersion)) reasons.push('runtime-profile');
  if (!authorization.optIn || authorization.authorized !== 'confirmed' || !sameTarget(target,authorization))
    reasons.push('authorization');
  if (devices.some(d => d.state !== 'quiet')) reasons.push('devices');
  if (slots.some(s => s.state === 'running')) reasons.push('running');
  for (const [name,state] of Object.entries(current.work)) if (state !== 'quiet') reasons.push(name);
  for (const [name,state] of Object.entries(current.checks)) if (state !== 'confirmed') reasons.push(name);
  const length = timing.reservedMs;
  if (now + length > coveredUntil) reasons.push('coverage');
  const reviewUntil = Math.min(target.expiresAt,authorization.expiresAt);
  if (now + length >= reviewUntil) reasons.push('review-expiry');
  if (reasons.length) return stop('wait',...reasons);

  const limit = Math.min(coveredUntil,reviewUntil - 1,now + day);
  const sorted = slots.map((s,index) => ({...s,index})).sort(ordered);
  const clear = firstGap(now,limit,length,sorted);
  if (clear !== undefined)
    return {...stop('recheck'),...timing,start:clear,end:clear + length,
      expiresAt:Math.min(expiresAt,gapExpiresAt(clear,limit,length,sorted))};

  // Prefer any clear gap to a change. Only a specific future occurrence with a
  // matching one-use grant may be shown. Never chain multiple deferrals.
  let best:UpdateRehearsal | undefined;
  for (const item of sorted) {
    const {grant,source} = item;
    if (source === 'calendar' || item.timing !== 'flexible' || item.start <= now || !grant ||
        grant.source !== source || grant.id !== item.id || grant.revision !== item.revision ||
        grant.start !== item.start || grant.end !== item.end) continue;
    const rest = sorted.filter(other => other.index !== item.index);
    const start = firstGap(now,limit,length,rest);
    if (start === undefined || start >= item.end || start + length <= item.start) continue;
    const cost = item.end - item.start;
    const finishBy = Math.min(grant.finishBy,limit);
    const moveTo = firstGap(start + length,finishBy,cost,rest);
    if (moveTo === undefined || moveTo <= item.start) continue;
    // The earliest shift shown is provisional. A fresh check must still fit
    // both intervals before the same deadline, with no intervening work.
    const lastMove = gapExpiresAt(moveTo,finishBy,cost,rest) - 1;
    const delayMs = moveTo - item.start;
    if (!best || delayMs < best.deferral!.delayMs || delayMs === best.deferral!.delayMs && start < best.start!)
      best = {...stop('consider-one-deferral','review-occurrence'),...timing,start,end:start + length,
        expiresAt:Math.min(expiresAt,item.start,gapExpiresAt(start,lastMove,length,rest)),
        deferral:{index:item.index,source,moveTo,finish:moveTo + cost,delayMs}};
  }
  return best ?? {...stop('wait','protected-time'),...timing,expiresAt};
}
