import { z } from 'zod';
import { reminderInstant } from './reminders.js';
import type { Task } from './contracts.js';

const choices = ['helper', 'reviewer', 'lead', 'owner'] as const;
export type AdviceChoice = (typeof choices)[number];
export const reviewDecisionCommand = z.object({
  requestId:z.uuid(), epoch:z.uuid(), taskId:z.string().min(1).max(200), taskRevision:z.number().int().positive(),
  expectedRevision:z.number().int().nonnegative(), review:z.string().regex(/^[a-f0-9]{64}$/),
  choice:z.enum([...choices,'later']), confirmed:z.literal(true),laterMinutes:z.number().int().min(1).max(90).optional(),
}).strict().refine(c=>(c.choice==='later')===(c.laterMinutes!==undefined));
export type DecisionCommand = z.infer<typeof reviewDecisionCommand>;
export type DecisionReason = 'question'|'difference'|'uncertain';
export type ReviewDecision = {
  review:string; revision:number; reason:DecisionReason;
  options: {key:Exclude<AdviceChoice,'owner'>; name:string; text:string}[];
  state:'open'|'later'|'saved'; choice?:AdviceChoice; until?:number; laterMinutes?:number;
  priority:'urgent'|'important'|'normal'; timing?:string;
};

const marker = /^(AGREE|CHANGE|ASK)$/;
/** Markers route attention only. An answer never authorizes an action. */
export function checkReply(raw:string, lead=false) {
  const message=raw.trim(), [line,...rest]=message.split(/\r?\n/);
  const body=rest.join('\n').trim();
  if(!marker.test(line) || !body || (lead && line==='CHANGE') ||
      rest.some(s=>marker.test(s.trim())) || message.length>1600) return {status:'unknown' as const, text:message};
  return {status:line as 'AGREE'|'CHANGE'|'ASK', text:body};
}

export function compareAdvice(helper:string,reviewer:string,lead:string) {
  const check=checkReply(reviewer), final=checkReply(lead,true);
  let reason: DecisionReason|undefined;
  if(!helper.trim() || helper.length>1600 || check.status==='unknown' || final.status==='unknown')reason='uncertain';
  else if(check.status==='ASK'||final.status==='ASK')reason='question';
  else if(check.status==='CHANGE')reason='difference';
  return {reason,check,final};
}

/** In-app attention only. Never schedule a notification or infer a side of a DST transition. */
export function decisionTiming(task:Pick<Task,'due'|'dueTime'|'timezone'|'priority'>, zone:string, now:number) {
  let due:number|undefined;
  if(task.due){
    try { due=reminderInstant({date:task.due,time:task.dueTime||'23:59',timezone:task.timezone||zone}).instant??undefined; }
    catch { /* A missing time zone cannot justify postponement. */ }
    if(due===undefined)return {priority:'urgent' as const,timing:'Check Deadline'};
  }
  const minutes=due===undefined?Infinity:Math.floor((due-now)/60000);
  const priority=minutes<=30?'urgent' as const:task.priority==='high'||minutes<=240?'important' as const:'normal' as const;
  const timing=minutes<0?'Past Due':minutes<=30?'Due Soon':minutes<=240?'Due Within 4 Hours':task.priority==='high'?'High Priority':undefined;
  const delay=priority==='urgent'?10:priority==='important'?30:90;
  const laterMinutes=minutes<0?delay:Math.min(delay,minutes-5);
  return {priority,...(timing?{timing}:{}),...(laterMinutes>=1?{laterMinutes}:{}),...(due!==undefined?{due}:{})};
}
