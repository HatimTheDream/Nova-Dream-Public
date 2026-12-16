import test from 'node:test';
import {verifyBrowserUnitLimits} from '../scripts/release-delivery-browser-remote-worker.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { sha256 } from '../scripts/release-plan.mjs';
import { prepareDeliveryBrowser, canonicalBrowser, writeBrowserOnce, browserOptionsSchema, verifyBrowserAcceptance, verifyBrowserSessionAlive, createBrowserAcceptanceAdapter, browserAcceptanceInput } from '../scripts/release-delivery-browser.mjs';
import { verifyBrowserHealth, verifyDocumentIdentity, verifyPlaywrightClosure } from '../scripts/release-delivery-browser-driver.mjs';
import {remoteBrowserAcceptance,remoteBrowserCall,prepareRemoteBrowser,verifyRemoteBrowserSessionAlive} from '../scripts/release-delivery-browser-remote.mjs';
import {verifyBrowserTool,verifyRemoteBrowserMemory} from '../scripts/release-delivery-browser-primitives.mjs';
import {verifyInitialBrowserIdentity,verifySecondPage} from '../scripts/release-delivery-browser-checks.mjs';

const hash=v=>sha256(canonicalBrowser(v));
test('streamed tool verification covers later chunks and enforces exact size bounds',t=>{
  const {root}=fixture(t),path=join(root,'binary'),bytes=Buffer.alloc(3*64*1024+17,42);
  bytes[bytes.length-1]=219;writeFileSync(path,bytes);
  const ref={path,sha256:sha256(bytes)};
  assert.deepEqual(verifyBrowserTool(ref,{maximum:bytes.length}),{...ref,bytes:bytes.length});
  assert.throws(()=>verifyBrowserTool(ref,{maximum:bytes.length-1}),/browser-reference-not-bounded-file/);
  bytes[bytes.length-2]^=1;writeFileSync(path,bytes);
  assert.throws(()=>verifyBrowserTool(ref,{maximum:bytes.length}),/browser-reference-sha256-changed/);
});
test('remote browser checks the effective cgroup cap, cumulative peak and kernel OOM counters',()=>{
  const id=randomUUID(),milestone='second-page-ready',limit=2*1024**3;
  const sample={operationId:id,milestone,maxBytes:limit,peakBytes:Math.floor(limit*0.8),
    events:'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0\n'};
  verifyRemoteBrowserMemory(sample,id,milestone);
  for(const altered of [{maxBytes:limit/2},{peakBytes:sample.peakBytes+1},{peakBytes:0},
    {events:'oom 1\noom_kill 0\n'},{events:'oom 0\noom_kill 1\n'},
    {events:'oom 0\noom_kill 0\noom_group_kill 1\n'},{events:'oom 0\n'},
    {events:'oom 0\noom 0\noom_kill 0\n'},{operationId:randomUUID()},{milestone:'browser-closed'}])
    assert.throws(()=>verifyRemoteBrowserMemory({...sample,...altered},id,milestone),/browser-memory-/);
});
function fixture(t) {
  const parent=resolve(tmpdir()),root=mkdtempSync(join(parent,'nova-browser-'));
  t.after(()=>{assert.equal(dirname(root),parent);assert.ok(root.startsWith(parent+sep));rmSync(root,{recursive:true,force:true});});
  const file=join(root,'tool');writeFileSync(file,'tool');const ref={path:file,sha256:sha256('tool')};
  const options={format:1,node:ref,executable:ref,playwright:ref,ssh:ref,baseUrl:'http://127.0.0.1:4383',timeoutMs:300000,suite:'tasks-search-escape'};
  const context={journal:{directory:root},descriptor:{operation:{id:randomUUID(),priorCandidateId:sha256('prior'),workspaceEpoch:randomUUID()}},
    prior:{route:{route:'frontend'}},beforeNewEffect:async()=>{}};
  return {root,ref,options,context};
}
function remoteFixture(t){
  const f=fixture(t),id=f.context.descriptor.operation.id,now=Date.now(),transportPath=join(f.root,'transport.json'),closurePath=join(f.root,'closure.json');
  writeFileSync(transportPath,JSON.stringify({format:1,hostAlias:'fixture',sshConfig:f.ref}));writeFileSync(closurePath,'{}');
  const transport={path:transportPath,sha256:sha256(readFileSync(transportPath))},options={mode:'remote',playwright:{path:closurePath,sha256:sha256('{}')}};
  const original={binding:{operationId:id,options},startedAtMs:now,deadlineAtMs:now+300000};
  writeBrowserOnce(join(f.root,'original.json'),original);
  const beat={operationId:id,originalSha256:sha256(readFileSync(join(f.root,'original.json'))),pid:42,atMs:now+3000,browserAlive:true,transport:'remote-direct'};
  const status={state:'observed',operationId:id,originalSha256:beat.originalSha256,observedAtMs:now+4000,transportElapsedMs:100,
    files:{heartbeat:beat,prepared:{bindingSha256:hash(original.binding)}},unitState:'ActiveState=active\nMainPID=42\n'};
  return {...f,now,original,status,options,transport};
}
async function timedRemoteStatus(f,status=f.status,elapsed=100,delay=0){
  const ticks=[0,elapsed,elapsed+delay];let n=0;
  return remoteBrowserCall(f.original,f.transport,'status',{},async()=>({exitCode:0,stdout:JSON.stringify(status)}),()=>ticks[Math.min(n++,2)]);
}
test('remote liveness compares host times under positive and negative clock skew',async t=>{
  const f=remoteFixture(t);
  for(const skew of [3000,60000,-60000]){
    const status=await timedRemoteStatus(f,{...f.status,observedAtMs:f.now+skew,files:{...f.status.files,heartbeat:{...f.status.files.heartbeat,atMs:f.now+skew-1000}}});
    assert.doesNotThrow(()=>verifyRemoteBrowserSessionAlive(status,f.original,f.root,f.now));
  }
});
test('remote liveness rejects stale or future host beats, slow transport and expired original deadline',async t=>{
  const f=remoteFixture(t);
  for(const patch of [
    {files:{...f.status.files,heartbeat:{...f.status.files.heartbeat,atMs:f.status.observedAtMs-10001}}},
    {files:{...f.status.files,heartbeat:{...f.status.files.heartbeat,atMs:f.status.observedAtMs+1}}},
    {observedAtMs:undefined},
  ]){const status=await timedRemoteStatus(f,{...f.status,...patch});assert.throws(()=>verifyRemoteBrowserSessionAlive(status,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);}
  for(const elapsed of [10001,-1]){const status=await timedRemoteStatus(f,f.status,elapsed);assert.throws(()=>verifyRemoteBrowserSessionAlive(status,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);}
  const status=await timedRemoteStatus(f);
  assert.throws(()=>verifyRemoteBrowserSessionAlive(status,f.original,f.root,f.original.deadlineAtMs),/browser-original-remote-session-unavailable/);
});
test('remote status duration uses local monotonic elapsed time, not a claimed host duration',async t=>{
  const f=remoteFixture(t),times=[100,10101,10101];
  const status=await remoteBrowserCall(f.original,f.transport,'status',{},async()=>({exitCode:0,stdout:JSON.stringify({...f.status,transportElapsedMs:0})}),()=>times.shift());
  assert.equal(status.transportElapsedMs,10001);
  assert.throws(()=>verifyRemoteBrowserSessionAlive(status,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);
});
test('remote liveness bounds combined host age, round trip and delayed local consumption',async t=>{
  const f=remoteFixture(t),nineSecondsOld={...f.status,files:{...f.status.files,heartbeat:{...f.status.files.heartbeat,atMs:f.status.observedAtMs-9000}}};
  const slow=await timedRemoteStatus(f,nineSecondsOld,9000);
  assert.throws(()=>verifyRemoteBrowserSessionAlive(slow,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);
  const delayed=await timedRemoteStatus(f,f.status,100,9000);
  assert.throws(()=>verifyRemoteBrowserSessionAlive(delayed,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);
  // Copying host-controlled timing fields cannot manufacture a local timing observation.
  const copied={...await timedRemoteStatus(f)};
  assert.throws(()=>verifyRemoteBrowserSessionAlive(copied,f.original,f.root,f.now),/browser-original-remote-session-unavailable/);
});
test('lost remote status response resumes only the original session without relaunch',async t=>{
  const f=remoteFixture(t);writeBrowserOnce(join(f.root,'remote-launch-intent.json'),{operationId:f.original.binding.operationId});
  const modes=[];let fail=true,effects=0;f.context.beforeNewEffect=async()=>{effects++;};
  const run=async(_config,program)=>{
    const payload=JSON.parse(Buffer.from(program.match(/base64\.b64decode\('([^']+)'\)/)[1],'base64').toString());modes.push(payload.mode);
    if(fail){fail=false;throw Error('original-status-response-lost');}
    return {exitCode:0,stdout:JSON.stringify(f.status)};
  };
  const kept={dir:f.root,path:join(f.root,'original.json'),record:f.original,binding:f.original.binding};
  await assert.rejects(prepareRemoteBrowser(kept,f.context,{options:f.options,transport:f.transport,run}),/original-status-response-lost/);
  const proof=await prepareRemoteBrowser(kept,f.context,{options:f.options,transport:f.transport,run});
  assert.equal(proof.path,join(f.root,'prepared.json'));assert.deepEqual(modes,['status','status']);assert.equal(effects,0);
  assert.equal(JSON.parse(readFileSync(kept.path)).deadlineAtMs,f.original.deadlineAtMs);
});
test('pre-promotion browser reservation survives launch response loss without duplicate browser',async t=>{
  const {root,options,context,ref}=fixture(t);let launches=0;
  const launch=()=>{launches++;const dir=join(root,'browser-session'),original=JSON.parse(readFileSync(join(dir,'original.json')));
    writeBrowserOnce(join(dir,'heartbeat.json'),{operationId:original.binding.operationId,originalSha256:sha256(readFileSync(join(dir,'original.json'))),pid:process.pid,atMs:Date.now(),browserAlive:true,tunnelAlive:true});
    writeBrowserOnce(join(dir,'prepared.json'),{bindingSha256:hash(original.binding)});return {on(){},unref(){}};};
  const a=await prepareDeliveryBrowser(context,{options,transport:ref,launch});
  const b=await prepareDeliveryBrowser(context,{options,transport:ref,launch});assert.deepEqual(a,b);assert.equal(launches,1);
  await assert.rejects(prepareDeliveryBrowser(context,{options:{...options,suite:'tasks-search-focus'},transport:ref,launch}),/browser-original-binding-changed/);
  assert.equal(launches,1);
});
test('expired, closed or stale original browser cannot admit publication',async t=>{
  const {root,options,context,ref}=fixture(t);
  const launch=()=>{const dir=join(root,'browser-session'),original=JSON.parse(readFileSync(join(dir,'original.json')));
    writeBrowserOnce(join(dir,'heartbeat.json'),{operationId:original.binding.operationId,originalSha256:sha256(readFileSync(join(dir,'original.json'))),pid:process.pid,atMs:Date.now()-6000,browserAlive:true,tunnelAlive:true});
    writeBrowserOnce(join(dir,'prepared.json'),{bindingSha256:hash(original.binding)});return {on(){},unref(){}};};
  await assert.rejects(prepareDeliveryBrowser(context,{options,transport:ref,launch}),/browser-original-session-unavailable/);
  const dir=join(root,'browser-session'),record=JSON.parse(readFileSync(join(dir,'original.json')));
  assert.throws(()=>verifyBrowserSessionAlive(dir,record,record.deadlineAtMs),/browser-original-deadline-exhausted/);
  writeBrowserOnce(join(dir,'closed.json'),{});assert.throws(()=>verifyBrowserSessionAlive(dir,record),/browser-original-session-closed/);
});
test('observation cannot start a missing original browser',async t=>{
  const {root,options,context,ref}=fixture(t);
  await assert.rejects(prepareDeliveryBrowser(context,{options,transport:ref,inspectOnly:true}),/browser-original-preparation-not-dispatched/);
  assert.equal(existsSync(join(root,'browser-session','original.json')),false);
});
test('observing a reserved browser phase cannot dispatch a missing acceptance request',async t=>{
  const {root,options,context,ref}=fixture(t),op=context.descriptor.operation;
  Object.assign(op,{version:'2.7.7',buildVersion:'1.0.304'});
  const health={candidateId:op.priorCandidateId,epoch:op.workspaceEpoch,processIdentity:randomUUID(),serviceInputsSha256:sha256('service')};
  context.prior={route:{route:'frontend',serviceInputsSha256:health.serviceInputsSha256},sign:{frontendId:sha256('new')},publication:{frontendId:sha256('new')},
    installation:{state:'completed',operationId:op.id,journal:{phase:'completed',outcome:'selected',health,frontendId:sha256('new')}},
    assistant:{kind:'nova-delivery-saved-assistant-reply',key:randomUUID(),savedReplyAccepted:true,browserUiVerified:false}};
  const launch=()=>{const dir=join(root,'browser-session'),original=JSON.parse(readFileSync(join(dir,'original.json')));
    writeBrowserOnce(join(dir,'heartbeat.json'),{operationId:op.id,originalSha256:sha256(readFileSync(join(dir,'original.json'))),pid:process.pid,atMs:Date.now(),browserAlive:true,tunnelAlive:true});
    writeBrowserOnce(join(dir,'prepared.json'),{bindingSha256:hash(original.binding)});return {on(){},unref(){}};};
  await prepareDeliveryBrowser(context,{options,transport:ref,launch});
  const adapter=createBrowserAcceptanceAdapter({options,transport:ref,storeReceipt:()=>{throw Error('unexpected-write');}});
  context.intent={key:randomUUID(),input:await adapter.input(context)};let effects=0;context.beforeNewEffect=async()=>{effects++;};
  const observed=await adapter.observe(context);assert.equal(observed.state,'uncertain');assert.equal(effects,0);
  assert.equal(existsSync(join(root,'browser-session','accept-request.json')),false);
});
test('an acknowledged lost original daemon is not replaced',async t=>{
  const {root,options,context,ref}=fixture(t);let launches=0;
  const launch=()=>{launches++;writeBrowserOnce(join(root,'browser-session','failed.json'),{reason:'browser-original-session-lost'});return {on(){},unref(){}};};
  await assert.rejects(prepareDeliveryBrowser(context,{options,transport:ref,launch}),/browser-original-session-lost/);
  await assert.rejects(prepareDeliveryBrowser(context,{options,transport:ref,launch}),/browser-original-session-lost/);assert.equal(launches,1);
});
test('tool configuration refuses alternate origins and arbitrary browser suites',()=>{
  const ref={path:'/tool',sha256:'a'.repeat(64)},base={format:1,node:ref,executable:ref,playwright:ref,ssh:ref,baseUrl:'http://127.0.0.1:4383',timeoutMs:300000,suite:'tasks-search-escape'};
  assert.equal(browserOptionsSchema.safeParse({...base,baseUrl:'https://example.com'}).success,false);
  assert.equal(browserOptionsSchema.safeParse({...base,suite:'run-any-script'}).success,false);
});
test('readiness rejects wrong candidate, process, blocked selection and changed workspace',()=>{
  const h={application:'nova-dream-edition-3',status:'ready',candidateId:sha256('candidate'),processIdentity:randomUUID(),serviceInputsSha256:sha256('service'),
    frontend:{id:sha256('frontend'),version:'2.7.6',buildVersion:'1.0.303'}};
  const e={...h,epoch:randomUUID()};verifyBrowserHealth(h,e,e.epoch);
  for(const changed of [{candidateId:sha256('wrong')},{processIdentity:randomUUID()},{frontend:{...h.frontend,blocked:true}},{frontend:{...h.frontend,id:sha256('wrong')}}])
    assert.throws(()=>verifyBrowserHealth({...h,...changed},e,e.epoch));
  assert.throws(()=>verifyBrowserHealth(h,e,randomUUID()),/browser-workspace-epoch-changed/);
});
test('document proof is bound to selected assets and both version identities',()=>{
  const health={candidateId:sha256('backend'),frontend:{id:sha256('ui'),version:'2.7.6',buildVersion:'1.0.303'}};
  const doc={candidateId:health.candidateId,frontendId:health.frontend.id,version:'2.7.6',buildVersion:'1.0.303',assets:'/frontend/assets/'};
  verifyDocumentIdentity(doc,health);assert.throws(()=>verifyDocumentIdentity({...doc,frontendId:sha256('old')},health));
});

test('full browser health admits exact bundled fallback while frontend selection remains strict',()=>{
  const target={candidateId:sha256('full target'),version:'2.7.8',buildVersion:'1.0.305'},contract={route:'full',target};
  const health={application:'nova-dream-edition-3',status:'ready',candidateId:target.candidateId,processIdentity:randomUUID(),serviceInputsSha256:sha256('service'),
    frontend:{id:target.candidateId,version:target.version,buildVersion:target.buildVersion,source:'bundled',blocked:true}};
  const expected={...health,epoch:randomUUID()},document={candidateId:target.candidateId,frontendId:target.candidateId,version:target.version,buildVersion:target.buildVersion,
    assets:`/__bundled/${target.candidateId}/`};
  verifyBrowserHealth(health,expected,expected.epoch,contract);verifyDocumentIdentity(document,health,contract);
  assert.throws(()=>verifyBrowserHealth(health,expected,expected.epoch,{route:'frontend'}));
  for(const changed of [{candidateId:sha256('wrong')},{status:'failed'},...[
    {source:'frontend'},{id:sha256('old')},{version:'2.7.6'},{buildVersion:'1.0.303'},{blocked:'true'},
  ].map(frontend=>({frontend:{...health.frontend,...frontend}}))])
    assert.throws(()=>verifyBrowserHealth({...health,...changed},expected,expected.epoch,contract));
  for(const assets of [`/__frontend/${target.candidateId}/`,`/__bundled/${sha256('old')}/`,'/','/__bundled/../'])
    assert.throws(()=>verifyDocumentIdentity({...document,assets},health,contract),/browser-loaded-bundled-namespace-changed/);
  assert.throws(()=>verifyBrowserHealth({...health,frontend:{...health.frontend,blocked:false}},expected,expected.epoch,contract),/browser-selector-diagnostic-changed/);
});

test('full browser input and proof bind frozen bundled target and retain rejected-selector diagnostic',async t=>{
  const {root,context,options,ref}=fixture(t),op=context.descriptor.operation;
  Object.assign(op,{candidateId:sha256('new full'),version:'2.7.8',buildVersion:'1.0.305'});
  const health={candidateId:op.candidateId,epoch:op.workspaceEpoch,processIdentity:randomUUID(),serviceInputsSha256:sha256('service'),
    frontend:{id:op.candidateId,version:op.version,buildVersion:op.buildVersion,source:'bundled',blocked:true}};
  context.prior={route:{route:'full',targetCandidateId:op.candidateId},sign:{candidateId:op.candidateId,priorCandidateId:op.priorCandidateId},installation:{controllerCompleted:true,
    acceptanceIdentity:{kind:'maintained-installed-acceptance-identity',operationId:op.id,candidateId:op.candidateId,health}},
    assistant:{kind:'nova-delivery-saved-assistant-reply',key:randomUUID(),savedReplyAccepted:true,browserUiVerified:false,replySha256:sha256('reply'),savedMessageId:'message'}};
  const manifest=join(root,'base-manifest.json'),target=join(root,'target.json');writeFileSync(manifest,JSON.stringify({version:'2.7.5',buildVersion:'1.0.302'}));
  writeFileSync(target,JSON.stringify({bases:{private:{candidateId:op.priorCandidateId,manifest:{path:manifest,sha256:sha256(readFileSync(manifest))}}}}));
  context.descriptor.target={path:target,sha256:sha256(readFileSync(target))};
  const candidateId=op.candidateId;op.candidateId=null;op.stage='draft';
  const launch=()=>{const dir=join(root,'browser-session'),original=JSON.parse(readFileSync(join(dir,'original.json')));
    writeBrowserOnce(join(dir,'heartbeat.json'),{operationId:op.id,originalSha256:sha256(readFileSync(join(dir,'original.json'))),pid:process.pid,atMs:Date.now(),browserAlive:true,tunnelAlive:true});
    writeBrowserOnce(join(dir,'prepared.json'),{bindingSha256:hash(original.binding),epoch:op.workspaceEpoch,document:{candidateId:op.priorCandidateId},startedAtMs:Date.now()});return {on(){},unref(){}};};
  await prepareDeliveryBrowser(context,{options,transport:ref,launch});
  const input=browserAcceptanceInput(context,options,ref),prepared=JSON.parse(readFileSync(input.prepared.path));
  assert.deepEqual(input.fullTarget,{candidateId,version:op.version,buildVersion:op.buildVersion});
  const image=join(root,'screen.png'),closed=join(root,'closed.json');writeFileSync(image,'pixels');
  writeFileSync(closed,JSON.stringify({operationId:op.id,browserClosed:true,tunnelClosed:true}));
  const output={kind:'nova-real-browser-acceptance',operationId:op.id,inputSha256:hash(input),accepted:true,browserUiVerified:true,
    gatewayCoverage:'not-tested-loopback-host-surface',savedReplySha256:input.assistant.replySha256,savedMessageId:'message',
    startedAtMs:prepared.startedAtMs,completedAtMs:Date.now(),originalDocument:prepared.document,
    loadedDocument:{candidateId,frontendId:candidateId,version:op.version,buildVersion:op.buildVersion,assets:`/__bundled/${candidateId}/`},
    selectorDiagnostics:[{code:'retained-frontend-selector-rejected',servedSource:'bundled',blocked:true}],
    checks:['old-document-retained','old-client-fence','new-document-identity','retained-draft-after-refresh','ui-behavior','saved-assistant-reply-visible','owned-draft-cleaned'].map(name=>({name,passed:true})),
    screenshot:{path:image,sha256:sha256('pixels')},closed:{path:closed,sha256:sha256(readFileSync(closed))}};
  verifyBrowserAcceptance(output,input);
  for(const selectorDiagnostics of [undefined,[],[{code:'retained-frontend-selector-rejected',servedSource:'frontend',blocked:true}]])
    assert.throws(()=>verifyBrowserAcceptance({...output,selectorDiagnostics},input),/browser-selector-diagnostic-proof-changed/);
  assert.throws(()=>verifyBrowserAcceptance({...output,loadedDocument:{...output.loadedDocument,assets:'/'}},input),/browser-loaded-bundled-namespace-changed/);
  const altered={...input,fullTarget:{...input.fullTarget,version:'2.7.6'}};
  assert.throws(()=>verifyBrowserAcceptance({...output,inputSha256:hash(altered)},altered),/browser-full-target-binding-changed/);
  for(const patch of [{source:'frontend'},{id:sha256('other')},{version:'2.7.6'},{buildVersion:'1.0.303'}]){
    context.prior.installation.acceptanceIdentity.health={...health,frontend:{...health.frontend,...patch}};
    assert.throws(()=>browserAcceptanceInput(context,options,ref),/browser-full-bundled-identity-changed/);
  }
  context.prior.installation.acceptanceIdentity.health=health;
  context.prior.sign.candidateId=sha256('unsigned other');
  assert.throws(()=>browserAcceptanceInput(context,options,ref),/browser-full-target-binding-changed/);
  context.prior.sign.candidateId=candidateId;writeFileSync(manifest,'changed');
  assert.throws(()=>browserAcceptanceInput(context,options,ref),/hash|changed|mismatch/i);
});

test('full preparation and second tab verify a bound prior bundled fallback without relaxing frontend preparation',async()=>{
  const target={candidateId:sha256('prior bundled'),version:'2.7.8',buildVersion:'1.0.305'},epoch=randomUUID();
  const initial={health:{application:'nova-dream-edition-3',status:'ready',candidateId:target.candidateId,processIdentity:randomUUID(),serviceInputsSha256:sha256('service'),
    frontend:{id:target.candidateId,version:target.version,buildVersion:target.buildVersion,source:'bundled',blocked:true}},epoch,
    identity:{candidateId:target.candidateId,frontendId:target.candidateId,version:target.version,buildVersion:target.buildVersion,assets:`/__bundled/${target.candidateId}/`}};
  const binding={route:'full',priorCandidateId:target.candidateId,epoch,priorBundledTarget:target},contract=verifyInitialBrowserIdentity(initial,binding);
  assert.throws(()=>verifyInitialBrowserIdentity(initial,{...binding,route:'frontend'}));
  assert.throws(()=>verifyInitialBrowserIdentity(initial,{...binding,priorBundledTarget:{...target,version:'2.7.5'}}));
  assert.throws(()=>verifyInitialBrowserIdentity({...initial,health:{...initial.health,frontend:{...initial.health.frontend,source:'frontend'}}},binding));
  let closed=0,current=initial;
  const page={goto:async()=>{},locator:()=>({waitFor:async()=>{}}),evaluate:async()=>current.identity,
    request:{get:async url=>({ok:()=>true,json:async()=>url.endsWith('/api/health')?current.health:{epoch:current.epoch}})},close:async()=>{closed++;}};
  const context={newPage:async()=>page,pages:()=>[{},page]},options={baseUrl:'http://127.0.0.1:4383'};
  await verifySecondPage(context,options,initial,undefined,contract);assert.equal(closed,1);
  current={...initial,identity:{...initial.identity,assets:'/__frontend/'+target.candidateId+'/'}};
  await assert.rejects(verifySecondPage(context,options,initial,undefined,contract),/browser-loaded-bundled-namespace-changed/);assert.equal(closed,2);
});
test('acceptance requires screenshot integrity, all browser checks and owned process closure',t=>{
  const {root}=fixture(t),image=join(root,'screen.png'),closed=join(root,'closed.json'),id=randomUUID();writeFileSync(image,'pixels');
  writeFileSync(closed,JSON.stringify({operationId:id,browserClosed:true,tunnelClosed:true}));
  const binding={operationId:id,route:'frontend',epoch:randomUUID(),priorCandidateId:sha256('base'),options:{}},document={candidateId:binding.priorCandidateId};
  const originalPath=join(root,'original.json'),preparedPath=join(root,'prepared.json');
  writeFileSync(originalPath,JSON.stringify({binding,startedAtMs:100,deadlineAtMs:300}));
  writeFileSync(preparedPath,JSON.stringify({bindingSha256:hash(binding),epoch:binding.epoch,document,startedAtMs:110}));
  const expected={candidateId:binding.priorCandidateId,frontend:{id:sha256('ui'),version:'2.7.6',buildVersion:'1.0.303'}};
  const input={operationId:id,installed:{route:'frontend',installedHealth:expected},assistant:{replySha256:sha256('reply'),savedMessageId:'message'},
    original:{path:originalPath,sha256:sha256(readFileSync(originalPath))},prepared:{path:preparedPath,sha256:sha256(readFileSync(preparedPath))}};
  const out={kind:'nova-real-browser-acceptance',operationId:id,inputSha256:hash(input),accepted:true,browserUiVerified:true,
    gatewayCoverage:'not-tested-loopback-host-surface',savedReplySha256:input.assistant.replySha256,savedMessageId:'message',
    startedAtMs:110,completedAtMs:200,originalDocument:document,
    loadedDocument:{candidateId:expected.candidateId,frontendId:expected.frontend.id,version:expected.frontend.version,buildVersion:expected.frontend.buildVersion},
    checks:['old-document-retained','old-lazy-module','new-document-identity','retained-draft-after-refresh','ui-behavior','saved-assistant-reply-visible','owned-draft-cleaned'].map(name=>({name,passed:true})),
    screenshot:{path:image,sha256:sha256('pixels')},closed:{path:closed,sha256:sha256(readFileSync(closed))}};
  verifyBrowserAcceptance(out,input);assert.throws(()=>verifyBrowserAcceptance({...out,checks:out.checks.slice(1)},input),/browser-required-check-missing/);
  assert.throws(()=>verifyBrowserAcceptance({...out,checks:[...out.checks,out.checks[0]]},input),/browser-required-check-missing/);
  assert.throws(()=>verifyBrowserAcceptance({...out,loadedDocument:{...out.loadedDocument,frontendId:sha256('wrong')}},input),/browser-loaded-document-proof-changed/);
  assert.throws(()=>verifyBrowserAcceptance({...out,completedAtMs:301},input),/browser-acceptance-original-deadline-changed/);
  writeFileSync(image,'changed');assert.throws(()=>verifyBrowserAcceptance(out,input));
});
test('a corrupt tool closure is rejected before importing executable code',t=>{
  const {root}=fixture(t),path=join(root,'manifest.json');writeFileSync(path,'{}');
  assert.throws(()=>verifyPlaywrightClosure({path,sha256:sha256('not-the-file')}));
});
test('remote terminal evidence remains observable after deadline without redispatch',async t=>{
  const {root,context}=fixture(t),id=context.descriptor.operation.id,transportPath=join(root,'transport.json'),closurePath=join(root,'closure.json'),sshPath=join(root,'ssh');
  writeFileSync(sshPath,'ssh');writeFileSync(transportPath,JSON.stringify({format:1,hostAlias:'fixture',sshConfig:{path:sshPath,sha256:sha256('ssh')}}));writeFileSync(closurePath,'{}');
  const transport={path:transportPath,sha256:sha256(readFileSync(transportPath))},options={playwright:{path:closurePath,sha256:sha256('{}')}};
  writeBrowserOnce(join(root,'original.json'),{binding:{operationId:id,options},startedAtMs:Date.now()-600000,deadlineAtMs:Date.now()-300000});
  const input={operationId:id};context.intent={key:randomUUID()};writeBrowserOnce(join(root,'accept-request.json'),{key:context.intent.key,input});
  let effects=0;context.beforeNewEffect=async()=>{effects++;};const modes=[];
  const run=async(_config,program)=>{const match=program.match(/base64\.b64decode\('([^']+)'\)/),payload=JSON.parse(Buffer.from(match[1],'base64').toString());modes.push(payload.mode);
    return {exitCode:2,stdout:JSON.stringify({state:'gap',reason:'browser-retained-terminal-observed'})};};
  await assert.rejects(remoteBrowserAcceptance(context,{options,transport,dir:root,input,observeOnly:true,run}),/browser-retained-terminal-observed/);
  assert.deepEqual(modes,['status']);assert.equal(effects,0);
});
test('rejected collected browser proof preserves the remote profile and evidence',async t=>{
  const {root,context}=fixture(t),id=context.descriptor.operation.id,transportPath=join(root,'transport.json'),closurePath=join(root,'closure.json'),sshPath=join(root,'ssh');
  writeFileSync(sshPath,'ssh');writeFileSync(transportPath,JSON.stringify({format:1,hostAlias:'fixture',sshConfig:{path:sshPath,sha256:sha256('ssh')}}));writeFileSync(closurePath,'{}');
  const transport={path:transportPath,sha256:sha256(readFileSync(transportPath))},options={playwright:{path:closurePath,sha256:sha256('{}')}};
  writeBrowserOnce(join(root,'original.json'),{binding:{operationId:id,options},startedAtMs:Date.now()-600000,deadlineAtMs:Date.now()-300000});
  const input={operationId:id};context.intent={key:randomUUID()};writeBrowserOnce(join(root,'accept-request.json'),{key:context.intent.key,input});
  const modes=[],pixels=Buffer.from('pixels'),raw={screenshot:{path:'/private/screen.png',sha256:sha256(pixels)}};
  const run=async(_config,program)=>{const match=program.match(/base64\.b64decode\('([^']+)'\)/),payload=JSON.parse(Buffer.from(match[1],'base64').toString());modes.push(payload.mode);
    const output=payload.mode==='status'?{state:'observed',operationId:id,originalSha256:sha256(readFileSync(join(root,'original.json'))),files:{closed:{operationId:id,browserClosed:true,tunnelClosed:true},acceptance:raw},unitState:'ActiveState=inactive\nMainPID=0\n',ownedPids:[]}
      :{state:'screenshot',sha256:sha256(pixels),bytes:pixels.length,offset:0,base64:pixels.toString('base64')};return {exitCode:0,stdout:JSON.stringify(output)};};
  await assert.rejects(remoteBrowserAcceptance(context,{options,transport,dir:root,input,observeOnly:true,run,verifyBeforeCleanup:()=>{throw Error('browser-proof-rejected');}}),/browser-proof-rejected/);
  assert.deepEqual(modes,['status','screenshot']);assert.equal(existsSync(join(root,'remote-cleanup.json')),false);
});

test('remote browser needs both effective kernel limits before Chromium starts', () => {
  verifyBrowserUnitLimits('1476395008', '2147483648');
  for (const pair of [['max','2147483648'], ['1476395008','max'], ['1476395007','2147483648'],
      ['1476395008','2147483649'], ['','2147483648'], ['1476395008','']]) {
    assert.throws(() => verifyBrowserUnitLimits(...pair), /browser-unit-memory-policy-mismatch/);
  }
});
