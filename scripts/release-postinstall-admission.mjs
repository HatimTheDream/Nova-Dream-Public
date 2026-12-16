/** Pure verification of a plan, independent review and a bounded execution intent. */
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { z } from 'zod';
import { readEvidenceFile } from './release-plan.mjs';

const need=(v,r)=>{if(!v)throw Error(r);};
const hash=z.string().regex(/^[a-f0-9]{64}$/),ref=z.object({path:z.string().refine(isAbsolute),sha256:hash}).strict();
const json=r=>JSON.parse(readEvidenceFile(ref.parse(r),{maximum:8*1024**2}));

export function verifyPostinstallAdmission(request,plan,snapshot,operator,now){
 const {admission,...core}=request;need(admission,'postinstall-separate-execution-intent-required');
 need(plan.kind==='nova-postinstall-browser-recovery-plan'&&same(plan.request,core)&&same(plan.snapshot,snapshot)&&same(plan.operator,operator)
  &&plan.readOnly===true&&plan.hostEffects===false&&plan.journalWrites===false&&plan.plannedAtMs<=now&&now-plan.plannedAtMs<=900000,'postinstall-plan-binding-changed');
 const review=json(admission.review),intent=json(admission.intent);
 need(review.kind==='nova-postinstall-browser-plan-review'&&review.status==='passed'&&review.independentReview===true&&same(review.plan,admission.plan)
  &&review.operationId===request.operationId&&review.operatorAdapterIdentity===operator.adapterIdentity,'postinstall-independent-plan-review-required');
 if(request.firstSession)need(plan.operationId===request.operationId&&same(review.readiness,plan.browserReadiness)
   &&review.originalTransitionCoverage==='unverified'&&review.eventHighWaterMark===snapshot.eventHighWaterMark
   &&review.historySha256===snapshot.historySha256&&same(review.firstSession,request.firstSession)
   &&Number.isSafeInteger(review.reviewedAtMs)&&review.reviewedAtMs>=plan.plannedAtMs
   &&review.reviewedAtMs<=intent.issuedAtMs&&intent.installationPermitted===false
   &&intent.assistantDispatchPermitted===false&&intent.mailActivityPolicy==='blocked',
   'postinstall-first-session-review-required');
 need(intent.kind==='nova-postinstall-browser-execution-intent'&&intent.operationId===request.operationId&&same(intent.plan,admission.plan)&&same(intent.review,admission.review)
  &&intent.sessionId===request.sessionId&&intent.browserOnly===true&&intent.automaticReplayPermitted===false&&Number.isSafeInteger(intent.issuedAtMs)&&intent.issuedAtMs>=plan.plannedAtMs
  &&intent.issuedAtMs<=now&&Number.isSafeInteger(intent.expiresAtMs)&&now<intent.expiresAtMs&&intent.expiresAtMs-intent.issuedAtMs<=900000,'postinstall-finite-execution-intent-required');
}
