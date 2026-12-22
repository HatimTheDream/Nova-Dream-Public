import {retainedReleases} from './retained-transitions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {sha256} from '../scripts/release-plan.mjs';
import {verifyBrowserPredecessor} from '../scripts/release-delivery-browser-continuation.mjs';
import {minimumFullHoldBudgetMs,nextBrowserOptions,checkFullWindowBudget} from '../scripts/release-delivery-browser-qualification.mjs';
import {fullRemoteWindowMs,normalRemoteLimitMs,verifyRemoteWindow} from '../scripts/release-delivery-browser-primitives.mjs';
import {prepareRemoteBrowser,verifyRemoteToolsBeforeHold} from '../scripts/release-delivery-browser-remote.mjs';
import {browserBinding,browserOptionsSchema,canonicalBrowser} from '../scripts/release-delivery-browser.mjs';
import {qualifiedBrowserBuild,retainedWindowPolicy,verifyRetainedWindowPolicy} from '../scripts/release-delivery-browser-primitives.mjs';
import {createDeliveryRegistry} from '../scripts/release-delivery-adapters.mjs';

test('unregistered local previews cannot qualify as the installed browser target', () => {
  for (const version of ['2.35.2', '2.35.3', '2.35.5', '2.35.6', '2.35.7', '2.36.0', '2.42.3', '2.42.4', '2.42.5', '2.42.6', '2.42.7']) {
    assert.equal(qualifiedBrowserBuild(version), undefined);
  }
});

function fixture(t, version='2.28.46', buildVersion='1.0.419') {
  const dir=mkdtempSync(join(tmpdir(),'ordinary-browser-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const save=(name,object)=>{
    const raw=JSON.stringify(object),path=join(dir,name+'.json');
    writeFileSync(path,raw);return {path,sha256:sha256(raw)};
  };
  const id=randomUUID(),epoch=randomUUID(),oldId=sha256('prior'),nextId=sha256('target');
  const app=(candidateId,version,buildVersion)=>({candidateId,version,buildVersion});
  const predecessor = {
    ...Object.fromEntries(retainedReleases.map(({version,prior}) => [version, [prior.version,prior.buildVersion]])),
    '2.42.1': ['2.36.5','1.0.446'],
    '2.42.2': ['2.42.1','1.0.481'],
    '2.42.8': ['2.42.2','1.0.482'],
    '2.30.0': ['2.29.0','1.0.424'],
    '2.30.1': ['2.29.0','1.0.424'],
    '2.30.2': ['2.29.0','1.0.424'],
  }[version] ?? ['2.28.39','1.0.412'];
  const old=app(oldId,...predecessor);
  const next=app(nextId,version,buildVersion);
  const doc=a=>({...a,frontendId:a.candidateId,assets:`/__bundled/${a.candidateId}/`});
  const checks=['one-prior-document-and-unsent-draft','old-document-retained','old-client-fence','new-document-identity',
    'retained-draft-after-refresh','ui-behavior','owned-draft-cleaned'];
  const source={classificationComplete:true,unclassifiedRootCount:0,entryCount:5,inventorySha256:sha256('source'),
    metadataSha256:sha256('metadata'),projectionSha256:sha256('projection')};
  const units={browser:'private-browser',server:'private-server'};
  const plan={format:1,kind:'isolated-two-page-browser-memory-plan',fixtureId:id,inputSha256:sha256('fixture'),
    productionEffect:false,modelRequestsAllowed:false,source,apps:{prior:old,target:next},units};
  const item=(value)=>({fixtureId:id,...value});
  const files={'browser-done':item({accepted:false,sentModelRequests:0,memoryQualificationPassed:true,cgroup:'/system.slice/private-browser.service',checks}),
    'server-done':item({closed:true,cgroup:'/system.slice/private-server.service'}),'prior-ready':item({candidateId:oldId,epoch}),
    'target-ready':item({candidateId:nextId,epoch,atMs:12}),'switch':item({priorCandidateId:oldId,targetCandidateId:nextId,atMs:11}),
    'documents-prior-draft':item({documents:[doc(old)],draftRetained:true,atMs:10}),'motion-prior-first':item({reduced:true})};
  for(const [name,documents,atMs] of [['documents-new-page-ready',[doc(old),doc(next)],13],['documents-old-page-reloaded',[doc(next),doc(next)],14]])
    files[name]=item({documents,distinctPages:true,reducedMotion:[false,false],draftRetained:true,atMs});
  for(const name of checks)files['check-'+name]=item({name});
  for(const milestone of ['prior-draft-ready','new-page-ready','old-page-reloaded','browser-closed'])
    files['memory-'+milestone]=item({operationId:id,milestone,maxBytes:2**31,peakBytes:2**30,events:'oom 0\noom_kill 0'});
  const closed={ActiveState:'inactive',SubState:'dead',MainPID:'0',Result:'success',ExecMainStatus:'0'};
  const terminal={fixtureId:id,files,sourceAfterClosure:source,runHash:plan.inputSha256,originalOwnerPidsClosed:true,
    units:{browser:{...closed},server:{...closed}}};
  const review={format:1,kind:'retained-browser-window-qualification-review',status:'passed',independentReview:true,
    policy:retainedWindowPolicy,priorCandidateId:oldId,targetCandidateId:nextId};
  const tool=save('tool',{}),transport=save('transport',{format:1,hostAlias:'fixture',sshConfig:tool});
  const browserTools={format:1,mode:'remote',node:tool,executable:tool,playwright:tool,baseUrl:'http://127.0.0.1:4383',
    timeoutMs:300000,suite:'tasks-search-focus',user:'nova',directoryRoot:'/opt/nova-browser-data'};
  const base={directory:dir,candidateId:oldId,manifest:save('manifest',old)};
  const target={format:1,browserCapability:'available',browserTools,transport,bases:{private:base,public:base}};
  const prior={route:{route:'full',targetCandidateId:nextId},sign:{candidateId:nextId,priorCandidateId:oldId}};
  const descriptor={operation:{id:randomUUID(),workspaceEpoch:randomUUID(),priorCandidateId:oldId,candidateId:null,version:next.version,buildVersion:next.buildVersion}};
  function freeze(){
    review.plan=save('plan',plan);review.terminal=save('terminal',terminal);
    target.browserWindowQualification=save('review',review);descriptor.target=save('target',target);
  }
  const bind=()=>browserBinding({descriptor,prior},target.browserTools,transport);
  freeze();return {descriptor,prior,target,plan,terminal,review,save,freeze,bind};
}

test('normal package admission and signed browser consume one exact candidate-bound private review',async t=>{
  const f=fixture(t),registry=createDeliveryRegistry();
  const result=await registry.phasePreflight('package',f.descriptor,f.prior);
  assert.ok(result.includes('qualified-dependency-worker-transport-not-integrated')); // minimal test target has no packer
  const binding=f.bind();assert.equal(binding.windowPolicy.kind,retainedWindowPolicy);
  assert.equal(binding.windowPolicy.qualification.reviewSha256,f.target.browserWindowQualification.sha256);
  assert.equal(verifyRetainedWindowPolicy(binding.windowPolicy,binding),true);
  delete f.target.browserWindowQualification;f.descriptor.target=f.save('target',f.target);
  await assert.rejects(registry.phasePreflight('package',f.descriptor,f.prior),/ordinary-window-qualification-required/);
  assert.throws(f.bind,/ordinary-window-qualification-required/);
  f.descriptor.operation.version='2.28.45';f.descriptor.operation.buildVersion='1.0.418';
  assert.equal(f.bind().windowPolicy,undefined);
});

test('the release being built admits its measured browser proof in the package and the worker', async t => {
  const metadata = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const f = fixture(t, metadata.version, metadata.edition3.buildVersion);
  const registry = createDeliveryRegistry();
  await registry.phasePreflight('package', f.descriptor, f.prior);
  const binding = f.bind();
  assert.equal(verifyRetainedWindowPolicy(binding.windowPolicy, binding), true);

  const oldBase=f.target.bases.private.manifest;
  for (const [version,buildVersion] of [['2.28.50','1.0.423'],['2.28.39','1.0.412'],[binding.priorBundledTarget.version,'0.0.0']]) {
    const wrongPrior={...binding.priorBundledTarget,version,buildVersion};
    assert.throws(() => verifyRetainedWindowPolicy(binding.windowPolicy, {...binding,priorBundledTarget:wrongPrior}), /policy-target-changed/);
    f.target.bases.private.manifest=f.save('unaccepted-base',wrongPrior);
    f.freeze();
    assert.throws(f.bind,/qualification-prior-changed/);
  }
  f.target.bases.private.manifest=oldBase;
  f.freeze();
  const wrongBuild = {...binding, fullTarget: {...binding.fullTarget, buildVersion: '0.0.0'}};
  assert.throws(() => verifyRetainedWindowPolicy(binding.windowPolicy, wrongBuild), /policy-target-changed/);
  delete f.target.browserWindowQualification;
  f.descriptor.target = f.save('target', f.target);
  await assert.rejects(registry.phasePreflight('package', f.descriptor, f.prior), /qualification-required/);
  assert.throws(f.bind, /qualification-required/);
});

for (const [version, build, previousVersion, previousBuild] of [
  ['2.28.47', '1.0.420', '2.28.46', '1.0.419'],
  ['2.28.48', '1.0.421', '2.28.47', '1.0.420'],
  ['2.28.49', '1.0.422', '2.28.48', '1.0.421'],
  ['2.30.0', '1.0.425', '2.29.0', '1.0.424'],
  ['2.30.1', '1.0.426', '2.30.0', '1.0.425'],
  ['2.30.2', '1.0.427', '2.30.1', '1.0.426'],
  ['2.42.8', '1.0.488', '2.42.7', '1.0.487'],
  ...retainedReleases.map(({version, buildVersion, previousVersion, previousBuild}) =>
    [version, buildVersion, previousVersion, previousBuild]),
]) {
  test(`recovery update ${version} requires its own measured Tasks window and exact build`, t => {
    const f = fixture(t, version, build);
    const binding = f.bind();
    assert.equal(verifyRetainedWindowPolicy(binding.windowPolicy, binding), true);
    f.descriptor.operation.buildVersion = previousBuild;
    assert.throws(f.bind, /ordinary-window-qualification-required/);
    f.descriptor.operation.buildVersion = build;
    f.plan.apps.target.version = previousVersion;
    f.plan.apps.target.buildVersion = previousBuild;
    f.freeze();
    assert.throws(f.bind, /browser-qualification-plan-changed/);
  });
}

for (const [target, build, version, buildVersion] of [
  ['2.33.0', '1.0.431', '2.32.0', '1.0.430'],
  ['2.33.0', '1.0.431', '2.30.1', '1.0.426'],
  ['2.35.0', '1.0.433', '2.33.0', '1.0.431'],
  ['2.35.0', '1.0.433', '2.34.0', '1.0.432'],
  ['2.35.0', '1.0.433', '2.29.0', '1.0.423'],
  ['2.35.1', '1.0.434', '2.35.0', '1.0.433'],
  ['2.35.1', '1.0.434', '2.33.0', '1.0.431'],
  ['2.35.1', '1.0.434', '2.29.0', '1.0.423'],
  ['2.35.4', '1.0.437', '2.35.3', '1.0.436'],
  ['2.35.4', '1.0.437', '2.35.2', '1.0.435'],
  ['2.35.4', '1.0.437', '2.35.1', '1.0.434'],
  ['2.35.4', '1.0.437', '2.29.0', '1.0.423'],
  ['2.36.1', '1.0.442', '2.36.0', '1.0.441'],
  ['2.36.1', '1.0.442', '2.35.4', '1.0.437'],
  ['2.36.1', '1.0.442', '2.29.0', '1.0.423'],
  ['2.36.2', '1.0.443', '2.36.1', '1.0.442'],
  ['2.36.2', '1.0.443', '2.36.0', '1.0.441'],
  ['2.36.2', '1.0.443', '2.29.0', '1.0.423'],
  ['2.42.8', '1.0.488', '2.42.7', '1.0.487'],
  ['2.42.8', '1.0.488', '2.42.1', '1.0.481'],
  ['2.42.8', '1.0.488', '2.42.2', '1.0.481'],
  ['2.42.8', '1.0.488', '2.42.1', '1.0.482'],
  ['2.42.2', '1.0.482', '2.36.5', '1.0.446'],
  ['2.42.2', '1.0.482', '2.42.0', '1.0.480'],
  ['2.42.2', '1.0.482', '2.42.1', '1.0.480'],
  ['2.42.2', '1.0.482', '2.42.0', '1.0.481'],
  ['2.42.1', '1.0.481', '2.42.0', '1.0.480'],
  ['2.42.1', '1.0.481', '2.41.10', '1.0.479'],
  ['2.42.1', '1.0.481', '2.29.0', '1.0.424'],
  ['2.42.1', '1.0.481', '2.36.3', '1.0.444'],
  ['2.42.1', '1.0.481', '2.36.4', '1.0.445'],
  ['2.42.1', '1.0.481', '2.36.5', '1.0.445'],
  ['2.36.3', '1.0.444', '2.36.2', '1.0.443'],
  ['2.36.3', '1.0.444', '2.36.1', '1.0.442'],
  ['2.36.3', '1.0.444', '2.36.0', '1.0.441'],
  ['2.36.3', '1.0.444', '2.29.0', '1.0.423'],
  ['2.36.4', '1.0.445', '2.36.3', '1.0.444'],
  ['2.36.4', '1.0.445', '2.36.2', '1.0.443'],
  ['2.36.4', '1.0.445', '2.36.1', '1.0.442'],
  ['2.36.4', '1.0.445', '2.36.0', '1.0.441'],
  ['2.36.4', '1.0.445', '2.29.0', '1.0.423'],
  ['2.36.5', '1.0.446', '2.29.0', '1.0.424'],
  ['2.36.5', '1.0.446', '2.36.4', '1.0.444'],
  ['2.36.5', '1.0.446', '2.36.3', '1.0.445'],
  ['2.30.1', '1.0.426', '2.30.0', '1.0.425'],
  ['2.30.2', '1.0.427', '2.30.0', '1.0.425'],
  ['2.30.2', '1.0.427', '2.30.1', '1.0.426']
]) test(`${target} refuses ${version} / ${buildVersion} as its installed predecessor`, t => {
  const f=fixture(t,target,build), binding=f.bind();
  const reviewOnly={...binding.priorBundledTarget,version,buildVersion};
  assert.throws(() => verifyRetainedWindowPolicy(binding.windowPolicy,{...binding,priorBundledTarget:reviewOnly}),/policy-target-changed/);
  f.target.bases.private.manifest=f.save('review-only-base',reviewOnly);
  f.freeze();
  assert.throws(f.bind,/qualification-prior-changed/);
});

test('normal release rejects changed evidence, wrong candidates, bad geometry, over-budget workers and open units',t=>{
  const f=fixture(t);
  for(const [obj,key,value] of [[f.plan.apps.target,'version','2.28.45'],[f.review,'independentReview',false],
    [f.review,'targetCandidateId',sha256('other')],[f.terminal,'sourceAfterClosure',{}],
    [f.terminal.files['documents-new-page-ready'],'distinctPages',false],[f.terminal.files['documents-old-page-reloaded'],'draftRetained',false],
    [f.terminal.files['memory-browser-closed'],'peakBytes',2**31],[f.terminal.units.server,'MainPID','99']]){
    const original=obj[key];obj[key]=value;f.freeze();assert.throws(f.bind);obj[key]=original;
  }
  f.freeze();f.save('terminal',{});assert.throws(f.bind);
});

function qualifiedFull(t) {
  const f=fixture(t,'2.36.5','1.0.446');
  const before={...f.target.browserTools,timeoutMs:normalRemoteLimitMs};
  f.target.browserTools=nextBrowserOptions({...f.target,full:{},browserTools:before},f.descriptor.operation,3*3600000);
  assert.equal(before.timeoutMs,1800000);
  assert.equal(f.target.browserTools.timeoutMs,2700000);
  f.freeze();
  return f;
}

test('only a newly derived full reviewed remote target receives the fixed longer window',t=>{
  const f=qualifiedFull(t),op=f.descriptor.operation,tools=f.target.browserTools;
  const base={...f.target,full:{},browserTools:{...tools,timeoutMs:normalRemoteLimitMs}};
  const next=(target,operation=op,budget=minimumFullHoldBudgetMs)=>nextBrowserOptions(target,operation,budget);
  for(const change of [{full:undefined},{browserWindowQualification:undefined},{browserCapability:'unavailable'},
    {browserTools:{...base.browserTools,suite:'tasks-search-escape'}},
    {browserTools:{...base.browserTools,timeoutMs:normalRemoteLimitMs-1}},
    {browserTools:{...base.browserTools,mode:undefined}}]){
    const target={...base,...change};
    assert.equal(next(target),target.browserTools);
  }
  assert.equal(next(base,{...op,buildVersion:'1.0.0'}),base.browserTools);
  assert.equal(next(base,{...op,version:'0.0.0'}),base.browserTools);
  assert.throws(()=>next(base,op,minimumFullHoldBudgetMs-1),/exceeds-delivery-budget/);
  assert.throws(()=>next({...f.target,browserWindowQualification:undefined}),/qualification-required/);
  for (const timeoutMs of [normalRemoteLimitMs+1,fullRemoteWindowMs-1,fullRemoteWindowMs+1]) {
    assert.equal(browserOptionsSchema.safeParse({...tools,timeoutMs}).success,false);
  }
  const binding=f.bind();
  verifyRemoteWindow(binding);
  assert.throws(()=>verifyBrowserPredecessor({},binding),/full-window-continuation-refused/);
  for (const change of [{sessionId:randomUUID()},{browserPredecessor:{}},{publicationContinuation:{}},
    {route:'frontend'},{windowPolicy:undefined},{windowPolicy:{...binding.windowPolicy,qualification:null}},
    {options:{...tools,timeoutMs:fullRemoteWindowMs+1}}]){
    assert.throws(()=>verifyRemoteWindow({...binding,...change}),/browser-(full|retained)-window/);
  }
  f.target.browserTools={...tools,timeoutMs:normalRemoteLimitMs};
  assert.throws(f.bind,/browser-full-window-target-changed/);
  f.freeze();
  const old=f.bind();
  assert.equal(old.options.timeoutMs,normalRemoteLimitMs);
  assert.throws(()=>browserBinding(f,tools,f.target.transport),/browser-full-window-target-changed/);
});

test('check the whole window before a new hold, preserve the clock for an existing operation',async t=>{
  const f=qualifiedFull(t),now=5000000;
  const registry=createDeliveryRegistry({clock:()=>now});
  assert.equal(minimumFullHoldBudgetMs,3600000+fullRemoteWindowMs);
  let remaining=minimumFullHoldBudgetMs,existing=null;
  const journal={deliveryPhase:()=>existing,deliveryOperatorContinuation:()=>null,
    loadDelivery:()=>({created_at:now-60000,descriptor:{observationBudgetMs:60000+remaining}})};
  const preflight=()=>registry.phasePreflight('recovery',f.descriptor,f.prior,{journal});
  await preflight();
  remaining--;
  await assert.rejects(preflight,/exceeds-delivery-budget/);
  existing={state:'reserved'};
  await preflight();
  checkFullWindowBudget(normalRemoteLimitMs,now,now);
  for(const end of [undefined,NaN,now,now+fullRemoteWindowMs-1]){
    assert.throws(()=>checkFullWindowBudget(fullRemoteWindowMs,now,end),/exceeds-delivery-budget/);
  }
});

function remotePlan(program,change=()=>{}) {
  const data=JSON.parse(Buffer.from(program.match(/b64decode\('([^']+)'\)/)[1],'base64'));
  const {original}=data,{binding}=original,{options,operationId}=binding;
  assert.equal(data.mode,'plan');
  assert.equal(Object.hasOwn(data,'intent'),false);
  const workers=Object.fromEntries(Object.entries(data.sources).map(([name,file])=>[name,sha256(Buffer.from(file.base64,'base64'))]));
  const plan={format:1,kind:'nova-remote-browser-plan',operationId,node:options.node,executable:options.executable,
    directory:options.directoryRoot+'/'+operationId,unit:'nova-browser-'+operationId,uid:1001,gid:1001,
    workerSha256:sha256(canonicalBrowser(workers)),originalSha256:sha256(canonicalBrowser(original)+'\n'),
    playwrightSha256:options.playwright.sha256,memoryMaxBytes:2147483648,hostReserveBytes:2147483648,windowPolicy:binding.windowPolicy};
  const response={state:'planned',existingOperation:false,plan,memoryAdmission:{availableBytes:4294967296,requiredBytes:4294967296}};
  change(response);
  return {exitCode:0,stdout:JSON.stringify({...response,planSha256:sha256(canonicalBrowser(plan))})};
}

test('pre-hold tool check uses only the exact read-only plan, rejects drift and creates no session',async t=>{
  const f=qualifiedFull(t),binding=f.bind(),now=5000000;
  const verify=change=>verifyRemoteToolsBeforeHold(binding,now,async(_,program)=>remotePlan(program,change));
  assert.equal(await verify(),undefined);
  for(const change of [r=>r.existingOperation=true,r=>r.plan.workerSha256=sha256('other'),
    r=>r.plan.node={...r.plan.node,sha256:sha256('other')},r=>r.plan.directory+='/extra',
    r=>r.plan.unit+='-other',r=>r.plan.uid=0,r=>r.memoryAdmission.availableBytes--]){
    await assert.rejects(verify(change),/browser-remote-(worker|plan|memory)/);
  }
  assert.throws(()=>readFileSync(join(dirname(f.descriptor.target.path),'original.json')),{code:'ENOENT'});
});

test('a late launch stops before writing intent, and cannot renew a retained clock',async t=>{
  const f=qualifiedFull(t),binding=f.bind(),{options,transport}=binding;
  const dir=dirname(f.descriptor.target.path),path=join(dir,'original.json');
  const kept={binding,dir,path},now=5000000,deadline=now+fullRemoteWindowMs;
  let limit=deadline-1,checks=0;
  const calls=[];
  const run=async(_config,program)=>{
    calls.push('plan');
    return remotePlan(program,r=>assert.equal(r.plan.originalSha256,sha256(readFileSync(path))));
  };
  const prepare=()=>prepareRemoteBrowser(kept,{beforeNewEffect:async()=>{if(++checks===3)limit--;}},
    {options,transport,clock:()=>now,deliveryDeadline:()=>limit,run});
  await assert.rejects(prepare,/exceeds-delivery-budget/);
  assert.throws(()=>readFileSync(path),{code:'ENOENT'});
  limit=deadline;
  await assert.rejects(prepare,/exceeds-delivery-budget/);
  assert.throws(()=>readFileSync(join(dir,'remote-launch-intent.json')),{code:'ENOENT'});
  kept.record=JSON.parse(readFileSync(path));
  assert.equal(kept.record.deadlineAtMs,deadline);
  await assert.rejects(prepareRemoteBrowser(kept,{beforeNewEffect:async()=>assert.fail()},
    {options,transport,clock:()=>deadline,deliveryDeadline:()=>deadline*2,run}),/original-deadline-exhausted/);
  assert.deepEqual(calls,['plan']);
  assert.deepEqual(JSON.parse(readFileSync(path)),kept.record);
});

for (const [version, buildVersion] of [['2.36.4','1.0.445'],['2.36.5','1.0.446'],['2.42.1','1.0.481'],['2.42.2','1.0.482']]) {
  test(`an unregistered full update from ${version} requires a new reviewed proof`,async t=>{
    const f=fixture(t);
    const prior={candidateId:f.descriptor.operation.priorCandidateId,version,buildVersion};
    f.target.bases.private.manifest=f.save('installed',prior);
    Object.assign(f.descriptor.operation,{version:'9.99.99',buildVersion:'1.9.999'});
    delete f.target.browserWindowQualification;
    f.descriptor.target=f.save('target',f.target);
    const registry=createDeliveryRegistry();
    await assert.rejects(registry.phasePreflight('package',f.descriptor,f.prior),/ordinary-window-qualification-required/);
    assert.throws(f.bind,/ordinary-window-qualification-required/);
  });
}



for (const [version, build] of [['2.42.1','1.0.481'],['2.42.2','1.0.482'],['2.42.8','1.0.488']])
test(`${version} requires an independently closed browser review even when a local draft survived`,async t=>{
  const f=fixture(t,version,build);
  const registry=createDeliveryRegistry();
  const binding=f.bind();
  assert.equal(verifyRetainedWindowPolicy(binding.windowPolicy,binding),true);
  assert.equal(binding.windowPolicy.qualification.reviewSha256,f.target.browserWindowQualification.sha256);
  const files=f.terminal.files;
  for(const [record,key,bad] of [
    [f.plan,'modelRequestsAllowed',true], [files['browser-done'],'sentModelRequests',1],
    [files['check-old-client-fence'],'name','draft-only'], [files['documents-old-page-reloaded'],'draftRetained',false],
    [files['target-ready'],'epoch',randomUUID()], [f.terminal.units.browser,'MainPID','23'],
    [files['memory-new-page-ready'],'peakBytes',2**31], [f.terminal,'originalOwnerPidsClosed',false],
    [f.review,'independentReview',false], [f.descriptor.operation,'buildVersion','1.0.479']
  ]){
    const original=record[key]; record[key]=bad; f.freeze();
    assert.throws(f.bind); record[key]=original;
  }
  f.freeze(); f.save('terminal',{});
  assert.throws(f.bind);
  delete f.target.browserWindowQualification;
  f.descriptor.target=f.save('target',f.target);
  await assert.rejects(registry.phasePreflight('package',f.descriptor,f.prior),/ordinary-window-qualification-required/);
  assert.throws(f.bind,/ordinary-window-qualification-required/);
});
