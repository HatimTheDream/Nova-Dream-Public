import { z } from 'zod';

/** A native schedule stays on its original Gateway. A profile link is a view, never an execution grant. */
export const hostJobId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.:_-]{0,127}$/);
export const scheduleReview = z.string().regex(/^[a-f0-9]{64}$/);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const base = { requestId:z.uuid(), epoch:z.uuid(), host:scheduleReview, jobId:hostJobId, review:scheduleReview };
export const hostScheduleChange = z.discriminatedUnion('action', [
  z.object({ ...base, action:z.literal('link'), agent:z.object({id:z.string().min(1).max(200), revision:z.number().int().positive()}).strict().nullable() }).strict(),
  z.object({ ...base, action:z.literal('time'), time, confirmed:z.literal(true) }).strict(),
  z.object({ ...base, action:z.literal('switch'), enabled:z.boolean(), confirmed:z.literal(true) }).strict(),
]);
export type HostScheduleChange = z.infer<typeof hostScheduleChange>;
export type HostScheduleRow = {
  id:string; name:string; review:string; agentId?:string; nativeAgent?:string;
  schedule:string; time?:string; timezone?:string; enabled:boolean; running:boolean;
  lastAt?:number; lastStatus?:'ok'|'error'|'skipped'; nextAt?:number;
  canSwitch:boolean; canRetime:boolean; reason?:string; awaiting?:boolean;
};
export type HostScheduleList = {
  epoch:string; host:string; enabled:boolean; editable:boolean; history:boolean;
  jobs:HostScheduleRow[]; agents:{id:string;revision:number;name:string}[];
};
export type HostRun = { at:number; status:'ok'|'error'|'skipped'|'unknown'; durationMs?:number };
export type HostScheduleResult = { status:'linked'|'confirmed'|'uncertain'|'original'; jobId:string };
