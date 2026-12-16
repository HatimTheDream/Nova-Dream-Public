/** Verify both closed owners before a new browser-only observation. */
import {dirname,basename,resolve,join} from 'node:path';
import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {readEvidenceFile} from './release-plan.mjs';
import {verifyClosedResume,verifyFirstSession} from './release-first-session-owner.mjs';
import {readSessionRef as json,SESSION_STEPS,digest} from './release-first-session-policy.mjs';
import {firstSessionTerminal} from './release-first-session-terminal.mjs';
const need=(v,r)=>{if(!v)throw Error(r);};

export function verifyFirstClose(journal,request,saved,browser,now,absent){
 const p=saved.proof,id=p.operationId,refs=request.firstSessionCloseout;
 const dir=dirname(refs.session.path),root=dirname(request.owner.session.path);
 need(same(p.storageSession,refs.session)&&resolve(dirname(dir))===resolve(root,'reconciliations')
   &&/^reconciliation-[0-9]{4,}$/.test(basename(dir)),'first-session-closure-location-changed');
 for(const [key,name]of Object.entries({session:'session.json',launcher:'waiting-launcher.json',intent:'intent.json',
   exit:'exit.json',childResult:'default-child-result.json',stdout:'stdout.json'}))
  need(resolve(refs[key].path)===resolve(dir,name),'first-session-closure-file-changed');
 const s=json(refs.session),w=json(refs.launcher),i=json(refs.intent),e=json(refs.exit),c=json(refs.childResult),o=json(refs.stdout);
 const config=json(s.config),entry=resolve(p.operator.sources.private.root,'edition3/scripts/release-deliver.mjs');
 const d=journal.loadDelivery(id).descriptor,node=json(d.target).artifactTools.node,old=json(request.owner.session);
 need(s.kind==='nova-storage-first-session-reconciliation-session'&&s.operationId===id&&s.mode==='reconcile-first-session'
   &&same(s.waitingLauncher,refs.launcher)&&same(s.reconciliationRequest,p.request)
   &&same(s.descriptor,old.descriptor)&&same(s.initialization,old.initialization)&&same(s.request,old.request)
   &&same(s.argv,[node.path,entry,s.mode,journal.directory,id,p.request.path])&&same(i.argv,s.argv)
   &&same(i.request,s.request)&&same(i.reconciliationRequest,p.request)&&i.sameReleaseOperation===true
   &&i.hostEffectsAllowed===true&&i.permittedEffects==='one-first-assistant-session-only'
   &&s.adapterIdentity===p.operator.adapterIdentity&&same(config.operatorContinuation.originalRequest,s.request),
   'first-session-closed-dispatch-changed');
 need(w.kind==='verified-waiting-release-launcher'&&w.dispatchAuthority===false&&w.operationId===id&&w.mode===s.mode
   &&resolve(w.entry.path)===entry&&resolve(w.cwd)===dirname(dirname(entry))&&same(w.config,s.config)&&same(w.node,node)
   &&same(w.reconciliationRequest,p.request)&&same(w.runner,config.runner)&&s.runnerPid===w.worker.pid
   &&w.worker.parentPid===w.owner.pid,'first-session-closed-launcher-changed');
 for(const r of [w.entry,w.runner,s.sourceReview,s.storageReview])readEvidenceFile(r,{maximum:8*1024**2});
 for(const owner of [w.owner,w.worker])absent(owner);
 need(e.returnCode===0&&c.returnCode===0&&c.originalChildClosed===true&&c.automaticNewOperationPermitted===false
   &&c.logBoundExceeded===false&&Number.isSafeInteger(e.finishedAtMilliseconds)
   &&e.finishedAtMilliseconds>=browser.createdAtMs&&e.finishedAtMilliseconds<=now
   &&o.kind==='nova-release-delivery'&&o.operationId===id&&o.firstSessionAccepted===true&&o.complete===false
   &&o.installationDispatched===false&&o.browserDispatched===false&&o.automaticReplayPermitted===false
   &&o.storageCloseoutPerformed===false&&same(o.firstSessionAuthority,request.firstSession)
   &&same(o.assistantSubsteps.map(child=>child.name),SESSION_STEPS)&&o.assistantSubsteps.every(child=>
     child.state==='completed'&&child.key===journal.deliveryPhase(id,'assistant/'+child.name)?.key)
   &&o.phases.at(-2).key===p.snapshot.assistantKey&&o.phases.at(-2).state==='completed'
   &&o.phases.at(-1).key===browser.key&&o.phases.at(-1).state==='gap'&&o.phases.at(-1).reason==='browser-original-deadline-exhausted',
   'first-session-closed-result-changed');
 for(const name of readdirSync(dirname(dir)).filter(n=>/^reconciliation-[0-9]{4,}$/.test(n))){
  const path=join(dirname(dir),name,'session.json');
  if(!existsSync(path))continue;
  const other=JSON.parse(readFileSync(path));
  if(other.mode===s.mode&&other.operationId===id)need(resolve(path)===resolve(refs.session.path),'first-session-other-owner-present');
 }
}

export function verifyInterruptedBrowser(journal,request,browser,grant,now,absent) {
 const id=request.operationId,a=journal.deliveryPhase(id,'assistant'),input=browser.input;
 const saved=verifyFirstSession(journal,id,{now}),p=saved.proof;
 const old=json(input.original),terminal=firstSessionTerminal(request,input,old,json(input.prepared));
 need(grant?.sha256===p.snapshot.previousGrantSha256&&grant.proof.bundlePrewrite&&same(saved,json(request.firstSession))
   &&a.state==='completed'&&same(a.current.output,input.assistant)&&same(json(a.current.receipt),input.assistant)
   &&digest(input.assistant.firstSession)===digest(a.current.output.firstSession)
   &&a.current.observedAtMs>=p.startedAtMs&&a.current.observedAtMs<p.deadlineAtMs
   &&terminal.observedAtMs<=p.startedAtMs+30000&&browser.createdAtMs>=a.current.observedAtMs
   &&browser.createdAtMs<p.deadlineAtMs&&browser.current.observedAtMs>=browser.createdAtMs
   &&browser.current.observedAtMs<=now&&browser.current.key===browser.key&&browser.externalId===id
   &&browser.state==='gap'&&browser.current.reason==='browser-original-deadline-exhausted'
   &&browser.current.receipt===null&&browser.current.output===null,'first-session-real-browser-gap-required');
 const prior=journal.db.prepare("SELECT at_ms FROM delivery_observations WHERE operation_id=? AND phase='assistant' AND at_ms<? ORDER BY id DESC LIMIT 1").get(id,p.startedAtMs);
 verifyClosedResume(journal,request,grant,{key:a.key,createdAtMs:a.createdAtMs,current:{observedAtMs:prior.at_ms}},now,absent);
 verifyFirstClose(journal,request,saved,browser,now,absent);
}
