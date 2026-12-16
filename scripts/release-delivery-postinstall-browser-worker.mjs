/** Current-installed recovery only; never claims survival of the original document. */
import {readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonicalBrowser,sha256,writeBrowserOnce,verifyBrowserTool} from './release-delivery-browser-primitives.mjs';
import {verifyPlaywrightClosure,documentIdentity,documentWindow,observeWindowPair,verifyBrowserHealth,verifyDocumentIdentity,tasks,draft,ownedDraftCleanup} from './release-delivery-browser-checks.mjs';
const need=(v,r)=>{if(!v)throw Error(r);},read=p=>JSON.parse(readFileSync(p,'utf8')),hash=v=>sha256(canonicalBrowser(v));
export const RECOVERY_READ_SEMANTICS='maintained-get-projections-with-existing-housekeeping';
export const RECOVERY_MAIL_POLICY=Object.freeze({mailActivityPolicy:'blocked',mailFunctionalityCoverage:'unverified'});
export function recoveryMailPolicy(value){
 if(value.mailActivityPolicy===undefined&&value.mailFunctionalityCoverage===undefined)return {};
 need(value.mailActivityPolicy===RECOVERY_MAIL_POLICY.mailActivityPolicy&&value.mailFunctionalityCoverage===RECOVERY_MAIL_POLICY.mailFunctionalityCoverage,'browser-recovery-mail-policy-invalid');return {...RECOVERY_MAIL_POLICY};
}
const isMailPath=path=>path==='/api/mail'||path.startsWith('/api/mail/');
export const RECOVERY_GAPS=Object.freeze(['old-document-retained','original-old-client-fence','actual-transition-observation']);
export const RECOVERY_CHECKS=Object.freeze(['existing-session-authenticated','current-document-identity','copied-draft-before-edit','copied-draft-after-reload','current-stale-client-get-rejected','current-ui-reload-reaction','copied-draft-after-client-reload','current-ui-behavior','existing-saved-reply-visible','owned-copy-draft-cleaned']);
const deadlineScope='current-installed-browser-deadline-recovery';
export const DEADLINE_CHECKS=Object.freeze([...RECOVERY_CHECKS.slice(0,7),'two-current-documents',
 ...RECOVERY_CHECKS.slice(7,9),'saved-reply-after-reload','owned-copy-draft-cleaned']);
export function selectExistingRecoverySession(cookies,sessions,deadlineAtMs,origin='http://127.0.0.1:4383'){
 const matches=cookies.filter(c=>/^e3_session_[a-f0-9]{32}$/.test(c.name)&&c.domain==='127.0.0.1'&&c.path==='/'&&typeof c.value==='string')
  .map(cookie=>({cookie,row:sessions.find(s=>s.digest===sha256(cookie.value))})).filter(v=>v.row);
 need(matches.length===1,'browser-recovery-single-existing-session-required');const selected=matches[0];
 need(Number.isSafeInteger(selected.row.expiresAtMs)&&selected.row.expiresAtMs>deadlineAtMs+30000&&/^[a-f0-9-]{36}$/.test(selected.row.deviceId),'browser-recovery-session-expiry-or-device-changed');
 need(!cookies.some(c=>(c.name==='e3_session'||/^e3_session_[a-f0-9]{32}$/.test(c.name))&&c.domain==='127.0.0.1'&&c.name!==selected.cookie.name),'browser-recovery-ambiguous-session-cookie');
 return {...selected,origin};
}
export function allowedRecoveryRequest(method,url,body,conversationId,origin='http://127.0.0.1:4383'){
 const parsed=new URL(url);if(parsed.origin!==origin||parsed.username||parsed.password)return false;
 if(method==='POST')return parsed.pathname==='/api/session'&&!parsed.search&&body==='{}';
 if(!['GET','HEAD'].includes(method))return false;
 if(!parsed.pathname.startsWith('/api/'))return parsed.pathname==='/'||/^\/(?:__bundled\/[a-f0-9]{64}\/|assets\/)[A-Za-z0-9_./-]+$/.test(parsed.pathname)||['/favicon.ico','/favicon.svg','/manifest.webmanifest'].includes(parsed.pathname);
 if(method!=='GET')return false;const params=parsed.searchParams,keys=[...params.keys()];
 if(parsed.pathname==='/api/agents/hub')return keys.length===1&&params.get('archived')==='false';
 if(parsed.pathname==='/api/calendar/state'){
  if(keys.length!==3||new Set(keys).size!==3||keys.some(k=>!['from','to','timezone'].includes(k)))return false;
  const from=params.get('from'),to=params.get('to'),zone=params.get('timezone'),date=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
  return date(from)&&date(to)&&[42,60].includes((Date.parse(to)-Date.parse(from))/86400000)&&typeof zone==='string'&&zone.length<=100&&/^[A-Za-z0-9_+/-]+$/.test(zone);
 }
 if(parsed.pathname==='/api/assistant/history/'+conversationId)return keys.length<=3&&new Set(keys).size===keys.length&&keys.every(k=>k==='offset'?/^(0|[1-9][0-9]{0,6})$/.test(params.get(k)):k==='resume'?params.get(k)==='1':k==='messageId'?/^[A-Za-z0-9_:.-]{1,200}$/.test(params.get(k)):false);
 return !parsed.search&&['/api/health','/api/access/context','/api/snapshot','/api/accounts','/api/home/library','/api/assistant/groups','/api/profile/progress','/api/assistant/service','/api/assistant/state','/api/assistant/models','/api/assistant/outputs'].includes(parsed.pathname);
}
export function recoveryRequestDiagnostic(url){
 const parsed=new URL(url),result={path:parsed.pathname.slice(0,192)};
 if(parsed.search){result.querySha256=sha256(parsed.search);if(parsed.pathname==='/api/calendar/state'){const p=parsed.searchParams;result.calendarQuery={};for(const key of ['from','to','timezone']){const value=p.get(key);if(p.getAll(key).length===1&&typeof value==='string'&&(key==='timezone'?value.length<=100&&/^[A-Za-z0-9_+/-]+$/.test(value):/^\d{4}-\d{2}-\d{2}$/.test(value)))result.calendarQuery[key]=value;}}}
 return result;
}
export async function recoveryFailureDiagnostics(page,directory){
 const result={pageAvailable:!!page&&!page.isClosed()};if(!result.pageAvailable)return result;
 let timer;try{result.state=await Promise.race([page.evaluate(()=>({path:location.pathname.slice(0,192),startupHandoffs:document.querySelectorAll('.startup-handoff').length,settledWorkspaces:document.querySelectorAll('.app-shell:not(.startup-handoff .app-shell)').length,taskSearchControls:document.querySelectorAll('[aria-controls="task-search-disclosure"]').length,taskSearchFields:document.querySelectorAll('[aria-label="Search tasks"]').length,activeElement:document.activeElement?.tagName??null})),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('diagnostic-state-timeout')),1500);})]);}catch{result.stateUnavailable=true;}finally{clearTimeout(timer);}
 try{const path=join(directory,'failure-ui.png');await page.screenshot({path,fullPage:false,timeout:2000});result.screenshot={path,sha256:sha256(readFileSync(path))};}catch{result.screenshotUnavailable=true;}
 return result;
}
function recoveryAccountsCount(value,policy){
 if(!policy.mailActivityPolicy){need(Array.isArray(value.accounts)&&!value.accounts.some(a=>['connected','refreshing'].includes(a.state)&&a.capabilities?.mailRead),'browser-recovery-connected-mail-not-admitted');return 0;}
 need(Array.isArray(value.accounts)&&value.accounts.length<=256&&value.accounts.every(a=>a&&['google','microsoft'].includes(a.provider)&&['connected','refreshing','reconnect','disconnected'].includes(a.state)&&typeof a.capabilities?.mailRead==='boolean'),'browser-recovery-account-projection-invalid');
 return value.accounts.filter(a=>['connected','refreshing'].includes(a.state)&&a.capabilities.mailRead).length;
}
export async function installRecoveryFence(context,api,input,authority,sessions,record,{clock=Date.now,priorCandidateId,origin='http://127.0.0.1:4383'}={}){
 need(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),'browser-recovery-origin-invalid');
 const mailPolicy=recoveryMailPolicy(authority),selected=selectExistingRecoverySession(await context.cookies(origin),sessions,authority.deadlineAtMs),expected=input.installed.installedHealth;
 const cookie=selected.cookie.name+'='+selected.cookie.value,headers={'cookie':cookie,'origin':origin,'x-edition3-client':'1','x-edition3-candidate':expected.candidateId};
 let companion=null;
 let staleArmed=false,staleObserved=false,sessionPosts=0,sessionAttempts=0,forwardedPosts=0,connectedMailReadAccounts=0,mailRequestsBlocked=0,mailRequestsForwarded=0,failure=null,designatedPage=null;const blocked=[];const blockedRecord=value=>{if(isMailPath(value.path))mailRequestsBlocked++;if(blocked.length<64)blocked.push({...value,path:value.path.slice(0,192)});};
 const current=()=>{need(!failure,failure??'browser-recovery-fence-failed');need(clock()>=authority.startedAtMs&&clock()<authority.deadlineAtMs,'browser-recovery-deadline-exhausted');};
 const guard=async()=>{
  current();const health=await api.get(origin+'/api/health',{headers,maxRedirects:0,timeout:15000});need(health.status()===200,'browser-recovery-health-unavailable');
  const h=await health.json();verifyBrowserHealth(h,expected,expected.epoch,{route:'full',target:input.fullTarget});
  const snapshot=await api.get(origin+'/api/snapshot',{headers,maxRedirects:0,timeout:15000});need(snapshot.status()===200&&!snapshot.headers()['set-cookie'],'browser-recovery-existing-session-unavailable');
  const s=await snapshot.json();await health.dispose();await snapshot.dispose();need(s.epoch===expected.epoch&&s.deviceId===selected.row.deviceId,'browser-recovery-session-workspace-changed');const accounts=await api.get(origin+'/api/accounts',{headers,maxRedirects:0,timeout:15000});need(accounts.status()===200&&!accounts.headers()['set-cookie'],'browser-recovery-accounts-unavailable');const accountState=await accounts.json();await accounts.dispose();connectedMailReadAccounts=recoveryAccountsCount(accountState,mailPolicy);current();return{backendObservationSemantics:RECOVERY_READ_SEMANTICS,...mailPolicy,connectedMailReadAccounts,candidateId:h.candidateId,processIdentity:h.processIdentity,epoch:s.epoch,deviceId:s.deviceId,sessionDigest:selected.row.digest,expiresAtMs:selected.row.expiresAtMs,health:h};
 };
 const initial=await guard();record('existing-session-authenticated',initial);
 need(typeof context.routeWebSocket==='function','browser-recovery-websocket-fence-unavailable');
 await context.routeWebSocket('**',ws=>{blockedRecord({method:'WEBSOCKET',...recoveryRequestDiagnostic(ws.url())});ws.close();});
 await context.route('**/*',async route=>{
  const request=route.request(),url=request.url(),method=request.method(),body=request.postData()??'';
  try{
   current();const owner=request.frame().page();if(!designatedPage||(owner!==designatedPage&&(!companion||owner!==companion))){blockedRecord({method,...recoveryRequestDiagnostic(url),reason:'browser-recovery-page-not-armed'});await route.abort('blockedbyclient');return;}if(!allowedRecoveryRequest(method,url,body,input.assistant.conversationId,origin)){
    blockedRecord({method,...recoveryRequestDiagnostic(url),bodySha256:body?sha256(body):null});await route.abort('blockedbyclient');return;
   }
   const pathname=new URL(url).pathname;
   if(pathname.startsWith('/api/'))need(!request.isNavigationRequest(),'browser-recovery-api-navigation-refused');
   if(method==='POST'){
    need(pathname==='/api/session'&&body==='{}','browser-recovery-session-body-changed');need(sessionAttempts<5,'browser-recovery-session-post-budget-exhausted');sessionAttempts++;await guard();
    const cookies=await context.cookies(origin),live=selectExistingRecoverySession(cookies,sessions,authority.deadlineAtMs);
    need(live.row.digest===selected.row.digest&&live.cookie.name===selected.cookie.name,'browser-recovery-token-changed');
   }
   const forwarded={...request.headers(),...headers};delete forwarded['host'];delete forwarded['content-length'];delete forwarded['if-none-match'];
   const stale=owner===designatedPage&&staleArmed&&!staleObserved&&method==='GET'&&pathname==='/api/snapshot';
   if(stale){forwarded['x-edition3-candidate']=priorCandidateId;need(/^[a-f0-9]{64}$/.test(forwarded['x-edition3-candidate']??''),'browser-recovery-prior-candidate-required');}
   if(method==='POST')forwardedPosts++;if(isMailPath(pathname))mailRequestsForwarded++;
   const response=await api.fetch(url,{method,headers:forwarded,...(method==='POST'?{data:body}:{}),maxRedirects:0,timeout:15000});
   need(response.status()<300||response.status()>=400,'browser-recovery-redirect-refused');need(!response.headers()['set-cookie'],'browser-recovery-token-created-or-rotated');
   if(pathname==='/api/accounts')connectedMailReadAccounts=recoveryAccountsCount(await response.json(),mailPolicy);
   if(method==='POST'){const value=await response.json();need(response.status()===200&&value.deviceId===selected.row.deviceId&&value.apiVersion===1,'browser-recovery-session-response-changed');sessionPosts++;}
   if(stale){const value=await response.json();need(response.status()===409&&value.code==='client_update','browser-recovery-stale-client-not-rejected');staleObserved=true;record('current-stale-client-get-rejected',{status:409,code:value.code,priorCandidateId:forwarded['x-edition3-candidate'],currentCandidateId:expected.candidateId});}
   await route.fulfill({response});await response.dispose();
  }catch(error){blockedRecord({method,...recoveryRequestDiagnostic(url),reason:error.message});failure=/^[a-z][a-z0-9-]{0,99}$/.test(error.message)?error.message:'browser-recovery-fence-failed';await route.abort('blockedbyclient').catch(()=>{});}
 });
 return{guard,arm:page=>{need(!designatedPage&&context.pages().length===1&&context.pages()[0]===page,'browser-recovery-single-page-required');designatedPage=page;},
 armSecond:page=>{
  current();
  const pages=context.pages();
  need(authority.acceptanceScope===deadlineScope && mailPolicy.mailActivityPolicy==='blocked'
   && designatedPage && staleObserved && !companion && page!==designatedPage
   && pages.length===2 && pages.includes(page) && pages.includes(designatedPage)
   && !designatedPage.isClosed() && !page.isClosed() && page.url()==='about:blank',
   'deadline-second-page-not-admitted');
  companion=page;
 },armStale:()=>{staleArmed=true;},staleObserved:()=>staleObserved,summary:()=>({backendObservationSemantics:RECOVERY_READ_SEMANTICS,...mailPolicy,connectedMailReadAccounts,mailRequestsBlocked,mailRequestsForwarded,sessionDigest:selected.row.digest,deviceId:selected.row.deviceId,sessionPosts,sessionAttempts,blocked,mutatingRequestsForwarded:forwardedPosts,onlyExistingSessionPost:true,failure,webSocketsForwarded:0,serviceWorkers:'block'})};
}
/** A persistent Chromium window must remain alive while its blank replacement is created. */
export async function prepareSingleRecoveryPage(context,fence){
 const previous=[...context.pages()];need(previous.length>0,'browser-recovery-original-window-required');
 const page=await context.newPage();need(!page.isClosed()&&previous.every(old=>!old.isClosed()),'browser-recovery-replacement-window-unavailable');
 for(const old of previous)await old.close();
 need(context.pages().length===1&&context.pages()[0]===page&&!page.isClosed(),'browser-recovery-single-page-required');
 fence.arm(page);return page;
}
async function nav(page,label){const rail=page.locator('#main-navigation');if(!await rail.isVisible()){const b=page.getByRole('button',{name:'Show main navigation',exact:true});if(await b.isVisible())await b.click();}await page.locator('#main-navigation').getByRole('button',{name:label,exact:true}).click();}
async function checkUi(page){await tasks(page);const search=page.getByRole('textbox',{name:'Search tasks',exact:true});await search.fill('Nova acceptance search');await search.press('Escape');need(await search.inputValue()===''&&await search.evaluate(e=>document.activeElement===e),'browser-recovery-search-escape-failed');await search.fill('Nova acceptance search');await page.getByRole('button',{name:'Clear task search',exact:true}).click();need(await search.inputValue()===''&&await search.evaluate(e=>document.activeElement===e),'browser-recovery-search-clear-failed');await page.locator('.breadcrumb').click();await page.keyboard.press('/');need(await search.evaluate(e=>document.activeElement===e),'browser-recovery-search-shortcut-failed');}
export function verifySavedHistory(history, assistant) {
 const expected = 'Nova verification ' + assistant.key + ' passed.';
 need(sha256(expected) === assistant.replySha256 && history.conversationId === assistant.conversationId
   && history.nativeId === assistant.nativeId && Array.isArray(history.messages), 'deadline-saved-conversation-changed');
 const matches = history.messages.filter(m => m.id === assistant.savedMessageId);
 need(matches.length === 1 && matches[0].role === 'assistant' && matches[0].text?.trim() === expected,
   'deadline-saved-message-changed');
 return {conversationId:assistant.conversationId, nativeId:assistant.nativeId,
   savedMessageId:assistant.savedMessageId, replySha256:assistant.replySha256};
}

// Watch the main frame before navigation. The app can restore a conversation
// and fetch history before its sidebar appears, without another selection.
async function reloadWithReply(page, assistant, current, epoch, message) {
 const before = await documentWindow(page, epoch);
 let committed = false;
 const navigated = frame => { if (frame === page.mainFrame()) committed = true; };
 page.on('framenavigated', navigated);
 try {
  const history = page.waitForRequest(req => committed && req.method() === 'GET'
    && req.frame() === page.mainFrame()
    && new URL(req.url()).pathname === '/api/assistant/history/' + assistant.conversationId,
    {timeout:105000});
  const restore = async () => {
   await page.reload({waitUntil:'domcontentloaded'});
   await current();
   await nav(page, 'Assistant');
  };
  const [request] = await Promise.all([history, restore()]);
  const response = await request.response();
  need(response?.ok(), 'deadline-history-reload-missing');
  const reply = verifySavedHistory(await response.json(), assistant);
  await message.waitFor({state:'visible',timeout:30000});
  need(await message.count() === 1, 'deadline-reloaded-message-not-unique');
  const after = await documentWindow(page, epoch);
  need(after.timeOrigin > before.timeOrigin && hash(before.document) === hash(after.document),
    'deadline-new-document-required');
  return {before, after, reply};
 } finally { page.off('framenavigated', navigated); }
}

async function verifyCurrentPair(context, page, request, fence, origin) {
 const {input, prepared} = request, expected = input.installed.installedHealth;
 const other = await context.newPage();
 try {
  fence.armSecond(other);
  await other.goto(origin, {waitUntil:'domcontentloaded'});
  await other.locator('.app-shell:not(.startup-handoff .app-shell)').waitFor({state:'visible',timeout:75000});
  const live = await fence.guard();
  const pair = await observeWindowPair(context, page, other, live.epoch, live.epoch, prepared.draft);
  need(pair.original.timeOrigin !== pair.opened.timeOrigin, 'deadline-distinct-documents-required');
  for (const window of [pair.original, pair.opened]) verifyDocumentIdentity(window.document, expected, {route:'full'});
  return pair;
 } finally { await other.close(); }
}
export async function runCurrentBrowserChecks(context,page,request,record,fence){
 const {input,prepared,authority}=request,origin=request.fixtureOrigin??'http://127.0.0.1:4383',expected=input.installed.installedHealth,contract={route:'full',target:input.fullTarget};
 const deadline=authority.acceptanceScope===deadlineScope;
 const current=async()=>{need(context.pages().length===1&&context.pages()[0]===page,'browser-recovery-single-page-required');await page.locator('.app-shell:not(.startup-handoff .app-shell)').waitFor({state:'visible',timeout:deadline?75000:45000});const guarded=await fence.guard(),live={health:guarded.health,epoch:guarded.epoch,identity:await documentIdentity(page)};verifyBrowserHealth(live.health,expected,live.epoch,contract);verifyDocumentIdentity(live.identity,live.health,contract);return live;};
 await page.goto(origin,{waitUntil:'domcontentloaded'});const initial=await current();record('current-document-identity',initial.identity);
 await tasks(page);need(await(await draft(page)).inputValue()===prepared.draft,'browser-recovery-copied-draft-missing');const draftScreenshot=join(request.directory,'copied-draft-ui.png');await page.screenshot({path:draftScreenshot,fullPage:false});record('copied-draft-before-edit',{draftSha256:sha256(prepared.draft),screenshotSha256:sha256(readFileSync(draftScreenshot))});
 await page.reload({waitUntil:'domcontentloaded'});await current();await tasks(page);need(await(await draft(page)).inputValue()===prepared.draft,'browser-recovery-reloaded-draft-lost');record('copied-draft-after-reload',{draftSha256:sha256(prepared.draft)});
 fence.armStale();await page.getByRole('button',{name:'Reload app',exact:true}).waitFor({state:'visible',timeout:45000});need(fence.staleObserved(),'browser-recovery-real-stale-response-required');record('current-ui-reload-reaction',{realServerResponse:true});
 await page.getByRole('button',{name:'Reload app',exact:true}).click();await page.waitForLoadState('domcontentloaded');await current();await tasks(page);need(await(await draft(page)).inputValue()===prepared.draft,'browser-recovery-client-reload-draft-lost');record('copied-draft-after-client-reload',{draftSha256:sha256(prepared.draft)});
 if(deadline)record('two-current-documents',await verifyCurrentPair(context,page,request,fence,origin));
 await checkUi(page);record('current-ui-behavior',{suite:'tasks-search-focus'});
 const text='Nova verification '+input.assistant.key+' passed.';need(sha256(text)===input.assistant.replySha256,'browser-recovery-saved-reply-hash-changed');await nav(page,'Assistant');
 const show=page.getByRole('button',{name:'Show assistant sidebar',exact:true});if(await show.isVisible())await show.click();
 const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/assistant/history/'+input.assistant.conversationId&&r.ok(),{timeout:30000});
 await page.locator('[data-conversation-id="'+input.assistant.conversationId+'"] button.saved-draft').click();const history=await(await pending).json();
 need(history.nativeId===input.assistant.nativeId&&history.messages.filter(m=>m.id===input.assistant.savedMessageId&&m.role==='assistant'&&m.text?.trim()===text).length===1,'browser-recovery-original-message-missing');
 if(deadline)verifySavedHistory(history,input.assistant);
 const message=page.getByRole('article',{name:'assistant message',exact:true}).filter({hasText:text});await message.waitFor({state:'visible'});need(await message.count()===1,'browser-recovery-original-message-not-unique');record('existing-saved-reply-visible',{conversationId:input.assistant.conversationId,nativeId:input.assistant.nativeId,savedMessageId:input.assistant.savedMessageId,replySha256:input.assistant.replySha256});
 const reloaded=deadline?await reloadWithReply(page,input.assistant,current,expected.epoch,message):null;
 const screenshot=join(request.directory,'accepted-ui.png');await page.screenshot({path:screenshot,fullPage:false});
 if(reloaded)record('saved-reply-after-reload',{...reloaded,screenshotSha256:sha256(readFileSync(screenshot))});
 await ownedDraftCleanup(page,prepared.draft);record('owned-copy-draft-cleaned',{originalProfileUnchanged:true});await current();await fence.guard();
 need(Date.now()<authority.deadlineAtMs,'browser-recovery-deadline-exhausted');return {loadedDocument:initial.identity,draftScreenshot:{path:draftScreenshot,sha256:sha256(readFileSync(draftScreenshot))},screenshot:{path:screenshot,sha256:sha256(readFileSync(screenshot))},fence:fence.summary()};
}
export async function currentBrowserWorker(requestPath){
 const directory=dirname(resolve(requestPath)),request=read(requestPath),{authority,input}=request;request.directory=directory;
 need(authority.operationId===input.operationId&&Date.now()>=authority.startedAtMs&&Date.now()<authority.deadlineAtMs,'browser-recovery-authority-expired');
 const options=request.original.binding.options;verifyBrowserTool(options.node,{maximum:128*1024**2});verifyBrowserTool(options.executable,{maximum:512*1024**2});
 const entry=verifyPlaywrightClosure({path:join(directory,'playwright-closure.json'),sha256:options.playwright.sha256});const checks=[];
 const memory=name=>{const cgroup=readFileSync('/proc/self/cgroup','utf8').split('\n').find(l=>l.startsWith('0::'))?.slice(3);need(cgroup?.startsWith('/')&&!cgroup.split('/').includes('..'),'browser-recovery-cgroup-invalid');const root='/sys/fs/cgroup'+cgroup;const proof={atMs:Date.now(),currentBytes:Number(readFileSync(root+'/memory.current','utf8')),peakBytes:Number(readFileSync(root+'/memory.peak','utf8')),maxBytes:Number(readFileSync(root+'/memory.max','utf8')),events:readFileSync(root+'/memory.events','utf8')};writeBrowserOnce(join(directory,'memory-'+name+'.json'),proof);need(proof.maxBytes===2147483648&&!/^oom(?:_kill|_group_kill)? [1-9]/m.test(proof.events),'browser-recovery-memory-limit-failed');return proof;};
 const record=(name,detail)=>{need(!checks.some(c=>c.name===name),'browser-recovery-duplicate-check');const check={name,passed:true,atMs:Date.now(),detail};writeBrowserOnce(join(directory,'check-'+String(checks.length+1).padStart(2,'0')+'.json'),check);checks.push(check);};
 let context,api,result,timer,fence,page;
 try{
  memory('before-launch');const playwright=await import(pathToFileURL(entry).href);api=await playwright.request.newContext({baseURL:'http://127.0.0.1:4383',ignoreHTTPSErrors:false,timeout:15000});
  context=await playwright.chromium.launchPersistentContext(join(directory,'profile'),{executablePath:options.executable.path,headless:true,chromiumSandbox:true,serviceWorkers:'block',viewport:{width:1280,height:800},acceptDownloads:false,timeout:30000,args:['--proxy-server=http://nova-browser-recovery-deny.invalid:9','--proxy-bypass-list=<-loopback>','--host-resolver-rules=MAP nova-browser-recovery-deny.invalid ~NOTFOUND']});context.setDefaultTimeout(20000);
  fence=await installRecoveryFence(context,api,input,authority,request.sessions,record,{priorCandidateId:request.original.binding.priorCandidateId});
  page=await prepareSingleRecoveryPage(context,fence);
  timer=setTimeout(()=>context.close().catch(()=>{}),Math.max(1,authority.deadlineAtMs-Date.now()));
  result=await runCurrentBrowserChecks(context,page,request,record,fence);const peak=memory('accepted');need(peak.peakBytes<=Math.floor(2147483648*0.8),'browser-recovery-memory-headroom-insufficient');
 }catch(error){let diagnostics;try{diagnostics=await recoveryFailureDiagnostics(page,directory);}catch{diagnostics={unavailable:true};}writeBrowserOnce(join(directory,'failed.json'),{diagnostics,operationId:input.operationId,reason:/^[a-z][a-z0-9-]{0,99}$/.test(error.message)?error.message:'browser-recovery-ui-check-failed',detail:String(error.message).slice(0,2000),atMs:Date.now(),completedChecks:checks.map(c=>c.name),fence:fence?.summary()??null});}
 finally{clearTimeout(timer);if(context)await context.close().catch(()=>{});if(api)await api.dispose().catch(()=>{});const closed={operationId:input.operationId,sessionId:authority.sessionId,browserClosed:!context||context.pages().length===0,atMs:Date.now()};writeBrowserOnce(join(directory,'closed.json'),closed);memory('closed');}
 if(result&&!existsSync(join(directory,'failed.json')))writeBrowserOnce(join(directory,'result.json'),{format:1,kind:'nova-postinstall-browser-recovery-acceptance',accepted:true,browserUiVerified:true,acceptanceScope:authority.acceptanceScope===deadlineScope?deadlineScope:'current-installed-browser-crash-recovery',...recoveryMailPolicy(authority),operationId:input.operationId,authority:request.authorityRef,inputSha256:hash(input),sessionId:authority.sessionId,startedAtMs:authority.startedAtMs,completedAtMs:Date.now(),originalTransitionCoverage:'unverified',transitionCoverageGaps:[...RECOVERY_GAPS],checks,...result,savedMessageId:input.assistant.savedMessageId,savedReplySha256:input.assistant.replySha256,newAssistantMessages:0,installationDispatched:false,sourceProfileInventorySha256:request.plan.profile.inventorySha256});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)currentBrowserWorker(process.argv[2]).catch(()=>{process.exitCode=1;});
