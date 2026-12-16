import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventFrame } from '@openclaw/gateway-protocol/frame-guards';
import type { AssistantOperation } from '../packages/domain/assistant.js';
import { previewLimit } from '../packages/domain/assistant-reply.js';
import type { AssistantTransport } from '../apps/service/gateway.js';
import { startServer } from '../apps/service/http.js';
import { ReplyReaders, replyCursor } from '../apps/service/assistant-reply.js';
import { phoneRouteAllowed } from '../apps/service/phone-policy.js';
import { emptyDraft } from '../packages/domain/contracts.js';

test('only exact read cursors can wait and cancellation and shutdown release all waiters', async () => {
  const cursor={id:randomUUID(),conversationId:randomUUID(),epoch:randomUUID(),after:1};
  const params=new URLSearchParams({...cursor,after:'1'});
  assert.deepEqual(replyCursor(params),cursor);
  for(const q of [params+'&after=1',params+'&extra=1',String(params).replace('after=1','after=-1'),
    String(params).replace(cursor.id,'1'),String(params).replace('after=1','after=1.2')])
    assert.throws(()=>replyCursor(new URLSearchParams(q)),/active reply/);
  for(const verb of ['POST','PUT','PATCH','DELETE','GET'])
    assert.equal(phoneRouteAllowed('/api/assistant/reply',verb),verb==='GET');
  assert.equal(phoneRouteAllowed('/api/assistant/reply/all','GET'),false);
  const readers=new ReplyReaders();
  const op={...cursor,context:{},text:'saved',state:'running',lastSequence:1} as unknown as AssistantOperation;
  const abort=new AbortController();
  const wait=()=>readers.read(cursor,abort.signal,()=>op);
  const original=wait(); abort.abort(); await assert.rejects(original,/Return to/);
  const pending=Array.from({length:24},()=>readers.read(cursor,new AbortController().signal,()=>op));
  await assert.rejects(readers.read(cursor,new AbortController().signal,()=>op),/current conversation status/);
  readers.close();
  for(const read of pending)await assert.rejects(read,/Return to/);
  await assert.rejects(wait(),/Return to/);
});

test('preview rechecks current authority and cannot replay progress into a replaced chat', async () => {
  const readers=new ReplyReaders();
  const id=randomUUID(), conversationId=randomUUID(), epoch=randomUUID();
  const op={id,conversationId,epoch,context:{},text:'draft',state:'running',lastSequence:1} as AssistantOperation;
  const query={id,conversationId,epoch,after:1};
  const signal=new AbortController().signal;
  let authorized=true;
  const read=()=>readers.read(query,signal,()=>{if(!authorized)throw Error('access changed'); return op;});
  const old=read(); authorized=false; readers.notify(id);
  await assert.rejects(old,/access changed/);
  authorized=true;
  for(const change of [{epoch:randomUUID()},{conversationId:randomUUID()},{id:randomUUID()},{lastSequence:0},
    {steerTarget:'a'}, {context:{directAgent:{}}}]) {
    await assert.rejects(readers.read(query,signal,()=>({...op,...change} as AssistantOperation)),/current conversation/);
  }
  const stale=read(); readers.reset();
  await assert.rejects(stale,/current conversation/);
  const next=read(); op.text='Longer answer'; op.lastSequence=2; readers.notify(id);
  assert.deepEqual(await next,{id,conversationId,epoch,sequence:2,state:'text',text:'Longer answer'});
  op.text='x'.repeat(previewLimit+1);
  assert.equal(Object.hasOwn(await read(),'text'),false);
  op.text='Pending answer'; op.cancelRequested=true;
  assert.equal(Object.hasOwn(await read(),'text'),false);
  op.cancelRequested=false; op.text='Saved answer'; op.state='completed';
  assert.deepEqual(await read(),{id,conversationId,epoch,sequence:2,state:'settled'});
});

test('authenticated reply and discovery reads use the real service, preserve one send and disclose only current text', async t => {
  const directory=mkdtempSync(join(tmpdir(),'nova-reply-'));
  const listeners=new Set<(event: EventFrame)=>void>();
  const generation=randomUUID(), nativeId=randomUUID();
  let sends=0, discoveries=0, granted=true;
  const gateway:AssistantTransport={
    status:()=>({state:'ready',generation,grantedScopes:granted?['operator.read','operator.write']:[],modelAuthReady:true,methods:[],message:'sample'}),
    attachmentPolicy:()=>({}),models:async()=>[],
    discoverModels:async (mode,check)=>{check();discoveries++;return [{id:'sample/entry',name:mode,provider:'sample',available:true}];},
    subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},
    request:async <T>(method:string,input:any):Promise<T>=>{
      if(method==='sessions.create')return {key:input.key,sessionId:nativeId,entry:{sessionId:nativeId}} as T;
      if(method==='chat.history')return {sessionId:nativeId,messages:[],sessionInfo:{activeRunIds:[]}} as T;
      if(method==='chat.send'){sends++;return {runId:'sample-run'} as T;}
      return {} as T;
    }
  };
  const host=await startServer({directory,port:0,gateway});
  t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true});});
  const session=await fetch(host.origin+'/api/session',{method:'POST',headers:{'X-Edition3-Client':'1'}});
  const cookie=session.headers.get('set-cookie')!.split(';')[0], device=(await session.json()).deviceId;
  const get=(path:string,auth=true)=>fetch(host.origin+'/api/assistant/'+path,{headers:auth?{Cookie:cookie}:{}});
  assert.equal((await get('models?discovery=refresh',false)).status,401);
  for(const bad of ['view=all','discovery=full','discovery=refresh&discovery=auto','discovery=refresh&agentId=secondary'])
    assert.equal((await get('models?'+bad)).status,400);
  assert.equal(discoveries,0);
  for(const mode of ['auto','refresh'])assert.equal((await (await get('models?discovery='+mode)).json())[0].name,mode);
  assert.equal(discoveries,2);
  assert.equal((await (await get('models')).json())[0].name,'prepared');
  const {store,assistant}=host, epoch=store.epoch;
  const c=await assistant.create(device,{requestId:randomUUID(),epoch,title:'Example',projectId:null,model:'sample/entry'});
  const draft=store.mutate(device,{requestId:randomUUID(),epoch,kind:'draft',entityId:'draft:'+device+':'+c.id,expectedRevision:0,
    payload:{...emptyDraft,conversationId:c.id,text:'A local sample request.'}});
  const submitted=assistant.submit(device,{requestId:randomUUID(),epoch,conversationId:c.id,conversationRevision:c.revision,draftId:draft.id,draftRevision:draft.revision,projectRevision:0});
  for(let n=0;n<100&&!sends;n++)await new Promise(r=>setTimeout(r,10));
  assert.equal(sends,1);
  const cursor={id:submitted.id,conversationId:c.id,epoch}, url='reply?'+new URLSearchParams(cursor);
  const emit=(seq:number,text:string)=>{for(const fn of listeners)fn({type:'event',event:'agent',
    payload:{runId:'sample-run',sessionKey:c.nativeKey,stream:'assistant',seq,data:{text}}});};
  assert.equal((await get(url+'&after=0',false)).status,401);
  assert.equal((await get(url.replace(epoch,randomUUID())+'&after=0')).status,409);
  assert.equal((await get(url+'&after=20')).status,409);
  const pending=get(url+'&after=0');
  await new Promise(r=>setTimeout(r,35));emit(1,'Fresh text');
  const result=await pending;assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store');
  assert.deepEqual(await result.json(),{...cursor,state:'text',sequence:1,text:'Fresh text'});
  const chunk={runId:'sample-run',sessionKey:c.nativeKey,stream:'assistant',seq:2,data:{delta:' for this chat'}};
  for(const fn of listeners){fn({type:'event',event:'agent',payload:chunk});fn({type:'event',event:'agent',payload:chunk});}
  assert.deepEqual(await (await get(url+'&after=1')).json(),{...cursor,state:'text',sequence:2,text:'Fresh text for this chat'});
  assert.equal(assistant.operations().find(op=>op.id===submitted.id)?.text,'Fresh text');
  const revoked=get(url+'&after=2');
  await new Promise(r=>setTimeout(r,35));granted=false;emit(3,'Later text');
  assert.equal((await revoked).status,409);
  granted=true;
  const last=get(url+'&after=3');
  await new Promise(r=>setTimeout(r,35));
  for(const fn of listeners)fn({type:'event',event:'chat',payload:{runId:'sample-run',sessionKey:c.nativeKey,state:'final',message:{role:'assistant',content:'Settled answer'}}});
  assert.deepEqual(await (await last).json(),{...cursor,state:'settled',sequence:3});
  assert.equal(assistant.operations().find(op=>op.id===submitted.id)?.text,'Settled answer');
  assert.equal(sends,1);
});

test('discovery releases its HTTP wait on service drain and owns a late failure', {timeout:5000}, async t => {
  const directory=mkdtempSync(join(tmpdir(),'nova-discovery-'));
  let start!:()=>void, reject!:(error:Error)=>void;
  const modes = new Set<string>();
  const started=new Promise<void>(resolve=>{start=resolve;});
  const delayed = new Promise<never>((_, fail)=>{reject=fail;});
  const gateway:AssistantTransport={
    status:()=>({state:'ready',generation:'demo',grantedScopes:['operator.read'],modelAuthReady:true,methods:[],message:'sample'}),
    attachmentPolicy:()=>({}),models:async()=>[],subscribe:()=>()=>{},request:async()=>{throw Error('unexpected');},
    discoverModels:(mode,check)=>{check(); modes.add(mode); if(modes.size===2)start(); return delayed;},
  };
  const host=await startServer({directory,port:0,gateway});
  t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true});});
  const session=await fetch(host.origin+'/api/session',{method:'POST',headers:{'X-Edition3-Client':'1'}});
  const cookie=session.headers.get('set-cookie')!.split(';')[0];
  const pending = Promise.all(['?discovery=auto',''].map(suffix=>
    fetch(host.origin+'/api/assistant/models'+suffix,{headers:{Cookie:cookie}}).then(r=>r.status,()=>0)));
  await started;
  assert.deepEqual(modes,new Set(['auto','prepared']));
  try { await host.close(); assert.ok((await pending).every(status=>status!==200)); }
  finally { reject(Error('late catalog failure')); }
  await new Promise(r=>setImmediate(r));
});

test('a suffix cannot jump a gap, cross a run, replace a snapshot, or mix text with thinking',async()=>{
  const readers=new ReplyReaders(), signal=new AbortController().signal;
  const id=randomUUID(),conversationId=randomUUID(),epoch=randomUUID();
  const op={id,conversationId,epoch,context:{},state:'running',text:'Start',lastSequence:1,nativeRunId:'first'} as AssistantOperation;
  const read=async()=>readers.read({id,conversationId,epoch,after:0},signal,()=>op);
  const observe=(n:number,detail:Record<string,unknown>,stream='assistant')=>{
    op.lastSequence=n; readers.observe(op,stream,detail);
  };
  const expected=(text:string)=>({id,conversationId,epoch,sequence:op.lastSequence,state:'text',text});
  observe(1,{text:'Start'});observe(2,{delta:' hidden'},'thinking');observe(3,{delta:' words'});
  assert.deepEqual(await read(),expected('Start words'));
  observe(5,{delta:' missed'});assert.deepEqual(await read(),expected('Start'));
  observe(6,{text:'Start'});observe(7,{delta:' replacement',replace:true});assert.deepEqual(await read(),expected('Start'));
  observe(8,{text:'Start',itemId:'one'});observe(9,{delta:' other',itemId:'two'});assert.deepEqual(await read(),expected('Start'));
  observe(10,{text:'Start'});op.nativeRunId='next';observe(11,{delta:' other'});assert.deepEqual(await read(),expected('Start'));
  observe(12,{text:'Start'});readers.reset();observe(13,{delta:' later'});assert.deepEqual(await read(),expected('Start'));
  readers.close();
});
