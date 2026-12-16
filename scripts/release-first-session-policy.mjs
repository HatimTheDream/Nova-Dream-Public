/** Authorization for a first Assistant check that expired before its first child.
 * The old reservation and its deadline are immutable. No general retry mode. */
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { z } from 'zod';
import { readEvidenceFile, sha256 } from './release-plan.mjs';

export const FIRST_SESSION_BRANCH = 'operator/first-session-recovery';
export const SESSION_MS = 300000;
export const SESSION_STEPS = ['session','create','draft','submit','saved-reply'];
export const IDLE_CAUSE = 'assistant-original-deadline-exhausted';
export const SESSION_PLAN = 'nova-first-session-recovery-plan';
export const SESSION_AUTHORITY = 'nova-first-session-authority';
const need = (v, r) => { if (!v) throw Error(r); };
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const stamp = z.number().int().nonnegative().safe();
const ref = z.object({path:z.string().refine(isAbsolute),sha256:hash}).strict();
const source = z.object({root:z.string().refine(isAbsolute),repository:z.string(),branch:z.literal(FIRST_SESSION_BRANCH),
  commit:z.string().regex(/^[a-f0-9]{40}$/)}).strict();
const pair = type => z.object({private:type,public:type}).strict();
const owner = z.object({session:ref,launcher:ref,intent:ref,exit:ref,childResult:ref,stdout:ref}).strict();
const failure = z.object({response:ref,observation:ref,review:ref}).strict();
const admission = z.object({plan:ref,review:ref,intent:ref}).strict();
export const firstSessionRequest = z.object({
  format:z.literal(1),kind:z.literal('nova-first-session-recovery-request'),operationId:z.uuid(),sessionId:z.uuid(),
  historical:z.object({root:z.string().refine(isAbsolute),manifest:ref}).strict(),
  operatorSources:pair(source),ciRuns:pair(z.number().int().positive()),owner,failure,
  original:ref,prepared:ref,admission:admission.optional()
}).strict();
export const firstSessionAuthority = z.object({
  format:z.literal(1),kind:z.literal(SESSION_AUTHORITY),operationId:z.uuid(),sessionId:z.uuid(),
  startedAtMs:stamp,deadlineAtMs:stamp,request:ref,plan:ref,readiness:ref,storageSession:ref,
  snapshot:z.object({descriptorSha256:hash,targetIdentity:hash,previousGrantSha256:hash,
    assistantKey:z.uuid(),assistantInputSha256:hash,originalCreatedAtMs:stamp,originalDeadlineAtMs:stamp,
    observationsSha256:hash,prerequisitesSha256:hash,coordinatorSha256:hash,
    eventHighWaterMark:stamp,historySha256:hash}).strict(),
  operator:z.object({adapterIdentity:hash,sources:pair(source),ci:pair(ref),
    sourceFiles:z.array(z.object({name:z.string(),sha256:hash}).strict()).min(1).max(512)}).strict(),
  automaticRenewal:z.literal(false),installationPermitted:z.literal(false),
  browserDispatchPermitted:z.literal(false),maximumSubmissions:z.literal(1)
}).strict().refine(p => p.deadlineAtMs===p.startedAtMs+SESSION_MS
  && p.snapshot.originalDeadlineAtMs===p.snapshot.originalCreatedAtMs+SESSION_MS
  && p.startedAtMs>p.snapshot.originalDeadlineAtMs,'first-session-window-mismatch');

export const readSessionRef = r => JSON.parse(readEvidenceFile(ref.parse(r),{maximum:8*1024**2}));
export const canonical = value => JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export const digest = v => sha256(canonical(v));

export function validateUnstarted(parent, children, browser, now) {
  need(parent?.phase==='assistant' && parent.state==='uncertain' && !parent.externalId
    && parent.validation?.state!=='failed' && !parent.input.existingAssistantReply && parent.input.route==='full'
    && parent.input.budgetMs===SESSION_MS && parent.inputSha256===digest(parent.input)
    && parent.current?.reason==='producer-response-unavailable' && parent.current.receipt===null
    && parent.current.key===parent.key && !parent.current.externalId
    && same(parent.current.output,{originalOutcomeUncertain:true,originalKey:parent.key,producerErrorCode:IDLE_CAUSE})
    && parent.createdAtMs+SESSION_MS<=parent.current.observedAtMs && parent.current.observedAtMs<=now,
    'first-session-expired-parent-required');
  need(children.length===SESSION_STEPS.length+1 && children.every(c=>c===null) && browser===null,
    'first-session-never-started-children-required');
}

// No caller-provided time override. Only a durable claim can bind this new clock.
export function sessionWindow(journal, id, parent) {
  const originalDeadlineAtMs=parent.createdAtMs+SESSION_MS;
  const saved=journal.deliveryFirstSession?.(id);
  if(!saved)return {originalDeadlineAtMs,deadlineAtMs:originalDeadlineAtMs};
  const p=firstSessionAuthority.parse(saved.proof),s=p.snapshot;
  need(saved.sha256===digest(p)&&p.operationId===id&&saved.recordedAtMs===p.startedAtMs
    &&s.assistantKey===parent.key&&s.assistantInputSha256===parent.inputSha256
    &&s.originalCreatedAtMs===parent.createdAtMs&&s.originalDeadlineAtMs===originalDeadlineAtMs
    &&parent.input.route==='full'&&!parent.input.existingAssistantReply
    &&journal.deliveryOperatorContinuation(id)?.sha256===s.previousGrantSha256,
    'first-session-parent-binding-changed');
  return {originalDeadlineAtMs,deadlineAtMs:p.deadlineAtMs,firstSession:{authoritySha256:saved.sha256,
    sessionId:p.sessionId,startedAtMs:p.startedAtMs,deadlineAtMs:p.deadlineAtMs}};
}

export function sessionTimes(journal,id,parent) {
  const {deadlineAtMs,...evidence}=sessionWindow(journal,id,parent);
  return evidence;
}

export function verifySessionAdmission(request,plan,snapshot,operator,now) {
  const {admission,...core}=request;
  need(admission && plan.format===1 && plan.kind===SESSION_PLAN && plan.operationId===request.operationId
    && same(plan.request,core) && same(plan.operator,operator) && same(plan.snapshot,snapshot)
    && plan.readOnly===true && plan.journalWrites===false && plan.hostEffects===false
    && Number.isSafeInteger(plan.plannedAtMs) && plan.plannedAtMs<=now && now-plan.plannedAtMs<=900000,
    'first-session-current-read-only-plan-required');
  const review=readSessionRef(admission.review),intent=readSessionRef(admission.intent);
  need(review.kind==='nova-first-session-plan-review' && review.status==='passed' && review.independentReview===true
    && review.operationId===request.operationId && same(review.plan,admission.plan)
    && same(review.readiness,plan.readiness) && review.operatorAdapterIdentity===operator.adapterIdentity
    && review.noSessionOrSubmit===true && review.originalWindowExpired===true
    && Number.isSafeInteger(review.reviewedAtMs) && review.reviewedAtMs>=plan.plannedAtMs && review.reviewedAtMs<=now,
    'first-session-independent-review-required');
  need(intent.kind==='nova-first-session-intent' && intent.operationId===request.operationId
    && same(intent.review,admission.review) && same(intent.plan,admission.plan)
    && intent.sessionId===request.sessionId && intent.assistantKey===snapshot.assistantKey
    && intent.maximumSubmissions===1 && intent.automaticReplayPermitted===false
    && intent.installationPermitted===false && intent.browserDispatchPermitted===false
    && Number.isSafeInteger(intent.issuedAtMs)&&intent.issuedAtMs>=review.reviewedAtMs&&intent.issuedAtMs<=now
    && Number.isSafeInteger(intent.expiresAtMs)&&now<intent.expiresAtMs&&intent.expiresAtMs-intent.issuedAtMs<=900000,
    'first-session-separate-execution-intent-required');
}
