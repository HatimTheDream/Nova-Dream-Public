import { createHash } from 'node:crypto';
import { z } from 'zod';
import { hostJobId, type HostScheduleRow, type HostRun } from '../../packages/domain/host-schedules.js';

const ms=z.number().int().min(0).max(8_640_000_000_000_000);
const revision=z.string().min(1).max(128);
const text=z.string().trim().min(1).max(190).regex(/^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$/);
const weekdays=/^(?:\*|[0-7](?:-[0-7])?(?:,[0-7](?:-[0-7])?)*|(?:SUN|MON|TUE|WED|THU|FRI|SAT)(?:-(?:SUN|MON|TUE|WED|THU|FRI|SAT))?)$/i;
const clock=/^([0-5]?\d) ([01]?\d|2[0-3]) \* \* (\S+)$/;
const timezone=z.string().min(1).max(85).refine(tz=>{
  try { new Intl.DateTimeFormat('en',{timeZone:tz}); return /^[A-Za-z0-9_+./-]+$/.test(tz); } catch { return false; }
});
const daily=z.object({kind:z.literal('cron'),expr:z.string().trim().max(148).refine(expr=>{
  const match=clock.exec(expr); return !!match && weekdays.test(match[3]);
}), tz:timezone, staggerMs:ms.optional()}).strict();
const byId=z.object({id:hostJobId}).strict();
const readParams={
  'cron.status':z.object({}).strict(), 'cron.get':byId,
  'cron.runs':byId.extend({scope:z.literal('job'),limit:z.literal(8),sortDir:z.literal('desc')}),
  'cron.list':z.object({includeDisabled:z.literal(true),includeDeliveryPreviews:z.literal(false),offset:z.number().int().min(0).max(999),
    limit:z.literal(100),sortBy:z.literal('name'),sortDir:z.literal('asc')}).strict(),
};
export type ScheduleRead = keyof typeof readParams;
const isScheduleRead=(method:string): method is ScheduleRead => Object.hasOwn(readParams,method);
const update=z.object({id:hostJobId,expectedConfigRevision:revision,patch:z.union([
  z.object({enabled:z.boolean()}).strict(),z.object({schedule:daily}).strict(),
])}).strict();
/** Restrict both RPC channels independently. No prompt, shell, delivery target or immediate run. */
export function validScheduleRequest(method:string,params:unknown,management:boolean) {
  return management ? method==='cron.update' && update.safeParse(params).success :
    isScheduleRead(method) && readParams[method].safeParse(params).success;
}

const status=z.enum(['ok','error','skipped']);
const runFields={nextRunAtMs:ms.nullish(),lastRunAtMs:ms.nullish(),lastRunStatus:status.nullish(),runningAtMs:ms.nullish()};
export const scheduler=z.object({enabled:z.boolean()});
const native=z.object({
  id:hostJobId, name:text, agentId:hostJobId.optional(), enabled:z.boolean(), updatedAtMs:ms, createdAtMs:ms,
  configRevision:revision.optional(), ...runFields,
  schedule:z.object({kind:z.string(),at:text.optional(),everyMs:ms.positive().optional(),expr:text.optional(),
    tz:z.string().max(85).optional(),staggerMs:ms.optional()}).passthrough(),
  state:z.object(runFields),
  owner:z.object({agentId:hostJobId.optional(),sessionKey:z.string().optional(),accountId:z.string().optional()}).optional(),
  payload:z.object({kind:z.string()}).optional(), delivery:z.object({mode:z.string().optional()}).optional(),
  pacing:z.unknown().optional(),trigger:z.unknown().optional(),deleteAfterRun:z.boolean().optional(),
});
export type NativeJob=z.infer<typeof native>;
export const jobResult=z.union([native,z.object({job:native}).transform(r=>r.job)]);
export const jobPage=z.object({ jobs:z.array(native).max(100),total:z.number().int().nonnegative().optional(),
  offset:z.number().int().nonnegative().optional(),hasMore:z.boolean().optional(),nextOffset:z.number().int().nonnegative().nullish() });
export const runPage=z.object({entries:z.array(z.object({jobId:hostJobId,ts:ms,runAtMs:ms.optional(),
  status:status.optional(),durationMs:ms.optional()})).max(8)});
export function publicRuns(id:string,value:unknown):HostRun[] {
  const {entries}=runPage.parse(value);
  if(entries.some(r=>r.jobId!==id)) throw Error('Wrong job');
  return entries.map(r=>({at:r.runAtMs??r.ts,status:r.status??'unknown',durationMs:r.durationMs}));
}

export const digest=(...parts:unknown[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const ownerOf=(job:NativeJob)=>digest(job.id,job.createdAtMs,job.agentId,job.owner?.agentId,job.owner?.sessionKey,job.owner?.accountId);
export const reviewOf=(host:string,job:NativeJob,link?:string)=>digest(host,ownerOf(job),job.name,job.enabled,job.configRevision,job.updatedAtMs,
  job.schedule.kind,job.schedule.tz,job.schedule.expr,job.schedule.at,job.schedule.everyMs,job.schedule.staggerMs,link);
export function timeChange(job:NativeJob,time:string) {
  const old=daily.parse(job.schedule);
  const [hour,minute]=time.split(':').map(Number);
  return daily.parse({...old,expr:[minute,hour,'*','*',clock.exec(old.expr)![3]].join(' ')});
}

export function summarize(job:NativeJob,review:string,active:boolean,editable:boolean,agentId?:string,awaiting=false):HostScheduleRow {
  const safe=daily.safeParse(job.schedule);
  const fields=safe.success ? clock.exec(safe.data.expr)! : undefined;
  const time=fields && fields[2].padStart(2,'0')+':'+fields[1].padStart(2,'0');
  const zone=timezone.safeParse(job.schedule.tz).data;
  const schedule=time ? (fields![3]==='*'?'Daily':fields![3]==='1-5'?'Weekdays':'Days '+fields![3])+' · '+time+' '+zone+
    (job.schedule.staggerMs?' · flexible start':'') :
    job.schedule.kind==='cron' ? [job.schedule.expr??'Recurring',zone].filter(Boolean).join(' · ') :
    job.schedule.kind==='every' && job.schedule.everyMs ? 'Every '+job.schedule.everyMs/1000+' seconds' :
    job.schedule.kind==='at' ? 'One time · '+(job.schedule.at??'Check host') : 'Managed trigger';
  const running=job.state.runningAtMs!=null || job.runningAtMs!=null;
  const protectedJob=!safe.success || !['agentTurn','systemEvent'].includes(job.payload?.kind??'') ||
    job.trigger!=null || job.pacing!=null || job.deleteAfterRun || job.delivery?.mode!=='none';
  const reason=awaiting?'Unconfirmed. Check this job in OpenClaw. Nova will not retry it.':
    !active?'Scheduling is off on this host.':running?'A run is in progress.':
    !job.configRevision?'The host did not supply a revision.':!editable?'Open this schedule on a compatible owner device.':
    protectedJob?'Manage this schedule in OpenClaw.':'';
  return { id:job.id,name:job.name,review,agentId,nativeAgent:job.agentId,enabled:job.enabled,running,schedule,time,timezone:zone,
    lastAt:job.state.lastRunAtMs??job.lastRunAtMs??undefined,lastStatus:job.state.lastRunStatus??job.lastRunStatus??undefined,
    nextAt:active&&job.enabled ? job.state.nextRunAtMs??job.nextRunAtMs??undefined:undefined,
    canSwitch:!reason, canRetime:!reason && !!time, reason:reason||undefined, awaiting };
}
