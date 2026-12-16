import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { EventFrame, HelloOk } from '@openclaw/gateway-protocol/frame-guards';
import { validateGatewaySuspendStatusParams } from '@openclaw/gateway-protocol';
import type { GatewayClientOptions } from '@openclaw/gateway-client';
import type { AssistantConnection } from '../packages/domain/assistant.js';
import { Store } from '../apps/service/store.js';
import { NativeUpdateLease } from '../apps/service/update-native-idle.js';
import { qualifyNativeUpdateStartup } from '../apps/service/update-native-startup.js';
import { Gateway } from '../apps/service/gateway.js';
import { ManagedRuntime } from '../apps/service/runtime.js';
import { updateMaintenanceBlockers } from '../apps/service/update-maintenance.js';

function setup(t:TestContext){
  const root=mkdtempSync(join(tmpdir(),'nova-native-lease-')),store=new Store(join(root,'app'));let time=Date.now();
  let owned={epoch:store.epoch,pid:112,url:'ws://127.0.0.1:55321',generation:randomUUID(),startedAt:time-5000,version:'2026.9.2' as '2026.9.2'|'2026.9.6'|'2026.9.8'},reportedVersion:string|undefined;
  let state:AssistantConnection={state:'ready',url:owned.url,generation:owned.generation,message:'',grantedScopes:['operator.read','operator.admin'],methods:['system.info','gateway.suspend.prepare','gateway.suspend.status','gateway.suspend.resume'],modelAuthReady:false};
  let current:{requestId:string;suspensionId:string;expiresAtMs:number}|undefined,busy=false,drop=false,prepares=0,resumes=0,systems=0;
  let transform=(method:string,result:Record<string,unknown>)=>result;
  const response=(method:string,result:Record<string,unknown>)=>transform(method,['2026.9.6','2026.9.8'].includes(owned.version)&&method==='gateway.suspend.prepare'?{...result,writeCustody:[]}:result);
  const requests:string[]=[];const listeners=new Set<(event:EventFrame)=>void>();
  const factory=()=>({start(){},async stop(){},status:()=>state,serviceInfo:()=>({id:'openclaw',name:'OpenClaw',state:'ready' as const,version:reportedVersion??owned.version}),subscribe(listener:(event:EventFrame)=>void){listeners.add(listener);return()=>listeners.delete(listener);},async request<T>(method:string,raw:unknown):Promise<T>{
    const input=raw as any;if(current&&current.expiresAtMs<=time)current=undefined;
    if(method==='system.info'){systems++;if(current)throw Error('suspended');return {pid:owned.pid,processInstanceId:'process-'+owned.pid} as T;}
    if(method==='gateway.suspend.prepare'){
      assert.equal(input.terminalPolicy,'preserve');assert.equal(input.drain,false);requests.push(input.requestId);prepares++;
      if(busy)return response(method,{status:'busy',reason:'active-work',activeCount:1,retryAfterMs:20000,blockers:[{kind:'terminal-session',count:1,message:'private task title'}]}) as T;
      if(current&&current.requestId!==input.requestId)throw Error('other lease');
      current??={requestId:input.requestId,suspensionId:randomUUID(),expiresAtMs:time+120000};current.expiresAtMs=time+120000;
      if(drop){drop=false;throw Error('lost reply');}return response(method,{status:'ready',suspensionId:current.suspensionId,expiresAtMs:current.expiresAtMs,activeCount:0,blockers:[]}) as T;
    }
    if(method==='gateway.suspend.resume'){resumes++;if(current&&current.suspensionId!==input.suspensionId)throw Error('wrong lease');const resumed=!!current;current=undefined;return response(method,{ok:true,status:'running',resumed}) as T;}
    throw Error(method);
  }});
  let modelReady=true,catalogReads=0,writeScope=true;
  const assistant={status:()=>({...state,grantedScopes:writeScope?['operator.read','operator.write']:['operator.read'],modelAuthReady:modelReady}),serviceInfo:()=>({id:'openclaw',name:'OpenClaw',state:'ready' as const,version:owned.version}),async models(){catalogReads++;assert.equal(current,undefined,'Models must be read only after native resume');return [];}};
  const runtime={updateIdentity:()=>owned,updateStartupBlockers:()=>[] as {code:string;message:string}[]};const lease=new NativeUpdateLease(store,runtime,factory,()=>time,assistant);store.setUpdateMaintenanceHeld(true);
  t.after(async()=>{await lease.close();store.close();rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
  return {root,store,lease,runtime,factory,assistant,response:(modify:typeof transform)=>transform=modify,modelReady:(ready:boolean)=>modelReady=ready,writeScope:(granted:boolean)=>writeScope=granted,catalogReads:()=>catalogReads,job:randomUUID(),requests,now:()=>time,advance:(ms:number)=>time+=ms,busy:(value=true)=>busy=value,drop:()=>drop=true,counts:()=>({prepares,resumes,systems}),version:(version:'2026.9.2'|'2026.9.6'|'2026.9.8')=>owned={...owned,version},reportVersion:(version:string|undefined)=>reportedVersion=version,disconnect:()=>state={...state,state:'disconnected'},event:()=>{for(const listener of listeners)listener({type:'event',event:'gateway.suspension',payload:{phase:'accepting'}});},restart:()=>{owned={...owned,pid:113,startedAt:time};current=undefined;},changeGeneration:()=>{owned={...owned,generation:randomUUID()};state={...state,generation:owned.generation};}};
}

for(const version of ['2026.9.6','2026.9.8'] as const)test(`${version} ready custody response acquires, renews and releases only after authenticated readiness`,async t=>{
  const f=setup(t);f.version(version);
  assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
  const receipt=f.store.internalRead<any>('update:native-lease:'+f.job);
  f.advance(30000);assert.deepEqual(await f.lease.acquire(f.job),[]);
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).suspensionId,receipt.suspensionId);
  assert.equal(f.counts().systems,1);assert.equal(f.catalogReads(),0);
  f.modelReady(false);assert.equal((await f.lease.release(f.job))[0].code,'native_readiness');
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'releasing');
  f.modelReady(true);assert.deepEqual(await f.lease.release(f.job),[]);
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'released');
  assert.equal(f.catalogReads(),2);assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
});

for(const version of ['2026.9.6','2026.9.8'] as const)test(`${version} busy custody facts remain blockers and never establish an idle lease`,async t=>{
  const f=setup(t);f.version(version);f.busy();
  for(const reason of ['active-work','gateway-draining']){
    // These are the four phases emitted by both reviewed snapshot producers.
    f.response((_,result)=>({...result,reason,activeCount:5,writeCustody:[
      {phase:'backup',count:1},{phase:'migration',count:2},{phase:'session-mutation',count:1},{phase:'terminal-persistence',count:1},
    ]}));
    assert.equal((await f.lease.acquire(f.job))[0].code,'native_busy');
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);assert.deepEqual(f.lease.pendingJobIds(),[]);
  }
  assert.equal(f.counts().resumes,0);
});

test('custody compatibility rejects malformed, active and unknown ready facts without broadening 9.2',async t=>{
  const cases:[string,'2026.9.2'|'2026.9.6'|'2026.9.8',(result:Record<string,unknown>)=>Record<string,unknown>][]=[
    ['missing custody','2026.9.6',({writeCustody,...rest})=>rest],
    ['active custody','2026.9.6',result=>({...result,writeCustody:[{phase:'backup',count:1}]})],
    ['malformed custody','2026.9.6',result=>({...result,writeCustody:null})],
    ['unknown field','2026.9.6',result=>({...result,newAuthority:true})],
    ['9.8 missing custody','2026.9.8',({writeCustody,...rest})=>rest],
    ['9.8 active custody','2026.9.8',result=>({...result,writeCustody:[{phase:'migration',count:1}]})],
    ['9.8 malformed custody','2026.9.8',result=>({...result,writeCustody:null})],
    ['9.8 unknown field','2026.9.8',result=>({...result,newAuthority:true})],
    ['old protocol extra field','2026.9.2',result=>({...result,writeCustody:[]})],
  ];
  for(const [name,version,modify]of cases)await t.test(name,async child=>{
    const f=setup(child);f.version(version);f.response((_,result)=>modify(result));
    assert.equal((await f.lease.acquire(f.job))[0].code,'native_unknown');assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
    assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'preparing');
  });
});

for(const version of ['2026.9.6','2026.9.8'] as const)test(`${version} busy custody validates phase, positive count, uniqueness and total activity`,async t=>{
  const f=setup(t);f.version(version);f.busy();
  for(const writeCustody of [
    [{phase:'unreviewed',count:1}],[{phase:'backup',count:0}],[{phase:'backup',count:-1}],
    [{phase:'backup',count:1.5}],[{phase:'backup',count:1,extra:true}],
    [{phase:'backup',count:1},{phase:'backup',count:1}],[{phase:'backup',count:2}],
  ]){
    f.response((_,result)=>({...result,writeCustody}));
    assert.equal((await f.lease.acquire(f.job))[0].code,'native_unknown');assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  }
});

for(const version of ['2026.9.6','2026.9.8'] as const)test(`${version} resume retains its strict reviewed response contract`,async t=>{
  const f=setup(t);f.version(version);assert.deepEqual(await f.lease.acquire(f.job),[]);
  f.response((method,result)=>method==='gateway.suspend.resume'?{...result,writeCustody:[]}:result);
  assert.equal((await f.lease.release(f.job))[0].code,'native_unknown');assert.equal(f.catalogReads(),0);
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'releasing');
  f.response((_,result)=>result);assert.deepEqual(await f.lease.release(f.job),[]);assert.equal(f.catalogReads(),1);
});

test('native resume retains a durable hold until real model readiness survives process recreation',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);f.modelReady(false);
  assert.equal(f.catalogReads(),0);
  assert.equal((await f.lease.release(f.job))[0].code,'native_readiness');
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'releasing');
  assert.deepEqual(f.lease.pendingJobIds(),[f.job]);assert.equal(f.store.updateMaintenanceHeld,true);
  const recreated=new NativeUpdateLease(f.store,f.runtime,f.factory,f.now,f.assistant);t.after(()=>recreated.close());
  assert.deepEqual(recreated.pendingJobIds(),[f.job]);
  assert.equal((await recreated.release(f.job))[0].code,'native_readiness');
  f.modelReady(true);assert.deepEqual(await recreated.release(f.job),[]);
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'released');assert.deepEqual(recreated.pendingJobIds(),[]);
  assert.equal(f.counts().prepares,1);assert.equal(f.catalogReads(),3);
});

test('post-resume readiness requires authenticated scopes and the same connection generation',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);f.writeScope(false);
  assert.equal((await f.lease.release(f.job))[0].code,'native_readiness');assert.equal(f.catalogReads(),0);
  f.writeScope(true);const models=f.assistant.models;f.assistant.models=async()=>{const result=await models();f.changeGeneration();return result;};
  assert.equal((await f.lease.release(f.job))[0].code,'native_readiness');
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).state,'releasing');
});

test('a successor native process must prove model readiness without receiving an old resume',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);f.modelReady(false);f.restart();
  assert.equal((await f.lease.release(f.job))[0].code,'native_readiness');assert.equal(f.counts().resumes,0);
  assert.deepEqual(f.lease.pendingJobIds(),[f.job]);f.modelReady(true);
  assert.deepEqual(await f.lease.release(f.job),[]);assert.equal(f.counts().resumes,0);
});

test('reviewed native versions must match the exact owned running process',async t=>{
  const f=setup(t);f.version('2026.9.6');f.reportVersion('2026.9.2');
  assert.equal((await f.lease.acquire(f.job))[0].code,'native_unknown');assert.equal(f.counts().prepares,0);
  f.reportVersion('2026.10.0');assert.equal((await f.lease.acquire(f.job))[0].code,'native_unknown');assert.equal(f.counts().prepares,0);
  f.reportVersion(undefined);assert.deepEqual(await f.lease.acquire(f.job),[]);
  assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
  assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).identity.version,'2026.9.6');
});

for (const nativeRunId of [randomUUID(), null]) test(`qualified uncertain history with ${nativeRunId === null ? 'no' : 'a known'} native identity still requires a native hold and verified restart journals`,async t=>{
  const f=setup(t),conversation={id:randomUUID(),state:'ready',nativeKey:'agent:main:kept',nativeId:randomUUID(),connectionGeneration:randomUUID()};
  const operation={id:randomUUID(),requestId:randomUUID(),epoch:f.store.epoch,conversationId:conversation.id,nativeKey:conversation.nativeKey,nativeId:conversation.nativeId,connectionGeneration:conversation.connectionGeneration,nativeRunId,state:'unknown',input:'Original kept input',context:{digest:'original'}};
  f.store.internalWrite('assistant:conversation:'+conversation.id,conversation);f.store.internalWrite('assistant:operation:'+operation.id,operation);
  const before=JSON.stringify(f.store.internalRead('assistant:operation:'+operation.id));
  assert.deepEqual(updateMaintenanceBlockers(f.store),[]);assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  f.busy();assert.equal((await f.lease.acquire(f.job))[0].code,'native_busy');assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  f.busy(false);f.runtime.updateStartupBlockers=()=>[{code:'native_startup_policy',message:'Unfinished restart work.'}];
  assert.equal((await f.lease.acquire(f.job))[0].code,'native_startup_policy');assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  assert.deepEqual(await f.lease.release(f.job),[]);f.runtime.updateStartupBlockers=()=>[];
  assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
  assert.equal(JSON.stringify(f.store.internalRead('assistant:operation:'+operation.id)),before);
});
test('native global lease renews and never uses terminal destruction or leaks task details',async t=>{
  const f=setup(t);assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
  f.advance(50000);assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(new Set(f.requests).size,1);assert.equal(f.counts().systems,1);
  assert.deepEqual(f.lease.pendingJobIds(),[f.job]);assert.deepEqual(await f.lease.release(f.job),[]);assert.deepEqual(f.lease.pendingJobIds(),[]);assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  f.busy();const result=await f.lease.acquire(randomUUID());assert.equal(result[0].code,'native_busy');assert.equal(JSON.stringify(result).includes('private task title'),false);
});
for(const version of ['2026.9.2','2026.9.8'] as const)test(`${version}: lost prepare reply and app helper restart recover and release only the original native lease`,async t=>{
  const f=setup(t);f.version(version);f.drop();assert.equal((await f.lease.acquire(f.job))[0].code,'native_unknown');assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
  const resumed=new NativeUpdateLease(f.store,f.runtime,f.factory,f.now,f.assistant);t.after(()=>resumed.close());assert.equal(resumed.snapshot(f.job).nativeSuspended,false);
  assert.deepEqual(await resumed.release(f.job),[]);assert.equal(new Set(f.requests).size,1);assert.equal(f.counts().resumes,1);assert.equal(f.counts().systems,1);
});
test('native process replacement retires its old receipt without resuming the successor',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);f.restart();assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  assert.deepEqual(await f.lease.release(f.job),[]);assert.equal(f.counts().resumes,0);assert.deepEqual(f.lease.pendingJobIds(),[]);
  assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(new Set(f.requests).size,2);assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
});
test('silent control changes invalidate a verified heartbeat until a new controlled acquisition',async t=>{
  const f=setup(t);
  const state=f.factory().status();
  for(const change of ['scope','methods','version'] as const){
    assert.deepEqual(await f.lease.acquire(f.job),[]);
    const methods=state.methods,scopes=state.grantedScopes;
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
    if(change==='scope')state.grantedScopes=['operator.read'];
    else if(change==='methods')state.methods=state.methods.filter(key=>key!=='gateway.suspend.status');
    else f.reportVersion('2026.9.8-1');
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false,change);
    state.methods=methods;state.grantedScopes=scopes;f.reportVersion(undefined);
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false,'A new observation is required');
    assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
  }
  assert.deepEqual(await f.lease.release(f.job),[]);
});

test('a clock reversal invalidates an observed suspension without losing recovery',async t=>{
  const f=setup(t);
  assert.deepEqual(await f.lease.acquire(f.job),[]);
  f.advance(-100);
  assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  f.advance(100);
  assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
  assert.deepEqual(await f.lease.release(f.job),[]);
});

test('expiry, connection changes and native admission events invalidate readiness',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);f.advance(106000);assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  await f.lease.acquire(f.job);f.event();assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  await f.lease.acquire(f.job);f.changeGeneration();assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);assert.equal((await f.lease.release(f.job))[0].code,'native_unknown');assert.equal(f.counts().resumes,0);
});
test('a concurrent job cannot acquire or release another controller lease',async t=>{
  const f=setup(t);await f.lease.acquire(f.job);const other=randomUUID();assert.equal((await f.lease.acquire(other))[0].code,'native_unknown');assert.deepEqual(await f.lease.release(other),[]);assert.equal(f.counts().resumes,0);assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
});
test('startup qualification is cached only for the same ready lease and failure stays releasable',async t=>{
  const f=setup(t);let checks=0;
  f.runtime.updateStartupBlockers=()=>{checks++;return [{code:'native_startup_policy',message:'Review startup.'}];};
  assert.equal((await f.lease.acquire(f.job))[0].code,'native_startup_policy');assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  await f.lease.acquire(f.job);assert.equal(checks,1);assert.deepEqual(await f.lease.release(f.job),[]);
  f.runtime.updateStartupBlockers=()=>{checks++;return [];};assert.deepEqual(await f.lease.acquire(f.job),[]);assert.equal(checks,2);assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
});
// Pause the real lease at a transport boundary. The fake child has already
// answered, while the promise is still in flight on the control connection.
function delayedLease(t:TestContext,waitFor='gateway.suspend.prepare',skip=0){
  const f=setup(t);
  let enter!:()=>void,finish!:()=>void,emit!:(event:EventFrame)=>void;
  const entered=new Promise<void>(resolve=>enter=resolve),pending=new Promise<void>(resolve=>finish=resolve);
  let checks=0,delayed=false;
  let held:{suspensionId:string;expiresAtMs:number}|undefined;
  let status=(expiresAtMs:number):unknown=>({status:'ready',expiresAtMs});
  const reads:unknown[]=[];
  f.runtime.updateStartupBlockers=()=>{checks++;return [];};
  const factory=()=>{
    const control=f.factory();
    return {...control,
      subscribe(listener:(event:EventFrame)=>void){emit=listener;return control.subscribe(listener);},
      async request<T>(method:string,params:unknown):Promise<T>{
        let result:unknown;
        if(method==='gateway.suspend.status'){
          reads.push(params);
          assert(held);
          assert.deepEqual(params,{suspensionId:held.suspensionId});
          result=status(held.expiresAtMs);
        }else{
          const value=await control.request<Record<string,unknown>>(method,params);
          if(method==='gateway.suspend.prepare'&&value.status==='ready'){
            held={suspensionId:String(value.suspensionId),expiresAtMs:Number(value.expiresAtMs)};
            if(waitFor==='gateway.suspend.status')emit({type:'event',event:'gateway.suspension',payload:{phase:'suspended'}});
          }
          result=value;
        }
        if(!delayed&&method===waitFor&&skip--===0){delayed=true;enter();await pending;}
        return result as T;
      },
    };
  };
  const lease=new NativeUpdateLease(f.store,f.runtime,factory,f.now,f.assistant);
  t.after(async()=>{finish();await lease.close();});
  const event=(event:string,payload:unknown={})=>emit({type:'event',event,payload});
  return {...f,lease,entered,finish,event,reads,checks:()=>checks,status:(read:typeof status)=>status=read};
}

test('a late native prepare cannot reestablish readiness after a lost connection or invalidated admission',async t=>{
  for(const event of ['e3.history-gap','e3.connected','e3.disconnected','e3.connection-stopped','gateway.suspension'])
    await t.test(event,async child=>{
      const f=delayedLease(child);f.version('2026.9.8');
      const pending=f.lease.acquire(f.job);
      await f.entered;
      const original=f.store.internalRead<any>('update:native-lease:'+f.job);
      f.event(event,{phase:'accepting'});
      f.finish();
      const blockers=await pending;
      assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
      assert.equal(blockers[0]?.code,'native_unknown');
      assert.equal(f.checks(),0);
      assert.deepEqual(f.reads,[]);
      assert.deepEqual(f.counts(),{prepares:1,resumes:0,systems:1});
      const saved=f.store.internalRead<any>('update:native-lease:'+f.job);
      assert.equal(saved.requestId,original.requestId);
      assert.equal(saved.processInstanceId,original.processInstanceId);
      assert.equal(saved.state,'held');
      assert.ok(saved.suspensionId);
      assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
      assert.deepEqual(await f.lease.acquire(f.job),[]);
      assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
      assert.equal(f.checks(),1);
      assert.equal(f.store.internalRead<any>('update:native-lease:'+f.job).suspensionId,saved.suspensionId);
      assert.deepEqual(f.requests,[saved.requestId,saved.requestId]);
      assert.deepEqual(await f.lease.release(f.job),[]);
      assert.equal(f.catalogReads(),1);
    });
});

test('a late native identity read cannot begin a suspension after an event gap',async t=>{
  const f=delayedLease(t,'system.info');
  const pending=f.lease.acquire(f.job);
  await f.entered;
  f.event('e3.history-gap');f.finish();
  const blockers=await pending;
  assert.equal(f.counts().prepares,0);
  assert.equal(blockers[0]?.code,'native_unknown');
  assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
  assert.deepEqual(f.lease.pendingJobIds(),[]);
  assert.deepEqual(await f.lease.acquire(f.job),[]);
  assert.equal(f.counts().systems,2);
  assert.deepEqual(await f.lease.release(f.job),[]);
});

// Check the installed protocol's argument validator and the application's
// supported response shapes. All managed children here are synthetic.
for(const version of ['2026.9.2','2026.9.6','2026.9.8'] as const)
  test(version+' suspended notification requires one exact read, a fresh startup check and the original lease',async t=>{
    const f=delayedLease(t);f.version(version);
    const pending=f.lease.acquire(f.job);
    await f.entered;
    f.event('tick');
    f.event('gateway.suspension',{phase:'suspended'});
    f.finish();
    assert.deepEqual(await pending,[]);
    const receipt=f.store.internalRead<any>('update:native-lease:'+f.job);
    assert.deepEqual(f.reads,[{suspensionId:receipt.suspensionId}]);
    assert.equal(validateGatewaySuspendStatusParams(f.reads[0]),true);
    assert.equal(validateGatewaySuspendStatusParams({requestId:receipt.requestId}),false);
    assert.equal(validateGatewaySuspendStatusParams({suspensionId:receipt.suspensionId,requestId:receipt.requestId}),false);
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,true);
    assert.equal(f.checks(),1);
    f.event('e3.history-gap');
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
    assert.deepEqual(await f.lease.acquire(f.job),[]);
    assert.equal(f.checks(),2);
    assert.equal(f.reads.length,1);
    assert.deepEqual(f.requests,[receipt.requestId,receipt.requestId]);
    assert.deepEqual(await f.lease.release(f.job),[]);
    assert.equal(f.counts().resumes,1);
  });

test('a suspended notice cannot override unavailable, unrecognized or contradictory status',async t=>{
  const responses:Record<string,(expiry:number)=>unknown>={
    unsupported:()=>{throw Error('not supported');}, running:()=>({status:'running'}),
    draining:()=>({status:'draining'}), missing:()=>({status:'ready'}),
    extended:expiresAtMs=>({status:'ready',expiresAtMs:expiresAtMs+1}),
    changed:expiresAtMs=>({status:'ready',expiresAtMs,activeCount:1}),
  };
  for(const [name,read] of Object.entries(responses))await t.test(name,async child=>{
    const f=delayedLease(child);f.status(read);
    const pending=f.lease.acquire(f.job);
    await f.entered;
    f.event('gateway.suspension',{phase:'suspended'});f.finish();
    assert.equal((await pending)[0]?.code,'native_unknown');
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
    assert.equal(f.checks(),0);
    assert.equal(f.reads.length,1);
    assert.equal(f.counts().prepares,1);
    assert.deepEqual(f.lease.pendingJobIds(),[f.job]);
    assert.deepEqual(await f.lease.release(f.job),[]);
    assert.equal(f.counts().resumes,1);
  });
});

test('a second signal or expired lease while checking status cannot revive a late response',async t=>{
  for(const event of ['e3.connected','e3.history-gap','gateway.suspension','expiry'])await t.test(event,async child=>{
    const f=delayedLease(child,'gateway.suspend.status');f.version('2026.9.8');
    const pending=f.lease.acquire(f.job);
    assert.equal(await Promise.race([f.entered.then(()=>true),pending.then(()=>false)]),true);
    if(event==='expiry')f.advance(105000);else f.event(event,{phase:'suspended'});
    f.finish();
    assert.equal((await pending)[0]?.code,'native_unknown');
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
    assert.equal(f.reads.length,1);
    assert.deepEqual(await f.lease.release(f.job),[]);
    assert.equal(f.counts().resumes,1);
  });
});

test('an interrupted renewal never clears, replaces or revives the original suspension',async t=>{
  for(const kind of ['busy','different lease','two signals','unknown phase','changed version'])await t.test(kind,async child=>{
    const f=delayedLease(child,'gateway.suspend.prepare',1);f.version('2026.9.6');
    assert.deepEqual(await f.lease.acquire(f.job),[]);
    const key='update:native-lease:'+f.job,original=f.store.internalRead(key);
    if(kind==='busy')f.busy();
    if(kind==='different lease')f.response((_,value)=>({...value,suspensionId:randomUUID()}));
    const pending=f.lease.acquire(f.job);
    await f.entered;
    if(kind==='changed version')f.reportVersion('2026.9.8');
    if(kind==='two signals')f.event('gateway.suspension',{phase:'accepting'});
    f.event('gateway.suspension',{phase:kind==='unknown phase'?'unknown':'suspended'});
    f.finish();
    assert.equal((await pending)[0]?.code,'native_unknown');
    assert.deepEqual(f.store.internalRead(key),original);
    assert.equal(f.lease.snapshot(f.job).nativeSuspended,false);
    assert.equal(f.reads.length,0);
    assert.equal(f.checks(),1);
    f.reportVersion(undefined);
    f.response((_,result)=>result);
    assert.deepEqual(await f.lease.release(f.job),[]);
    assert.equal(f.counts().resumes,1);
  });
});

test('closing during a late native prepare preserves its receipt without claiming readiness',async t=>{
  const f=setup(t);let finish!:()=>void,entered!:()=>void;
  const enteredPromise=new Promise<void>(resolve=>entered=resolve),wait=new Promise<void>(resolve=>finish=resolve);
  const factory=()=>{const transport=f.factory(),request=transport.request;return {...transport,async request<T>(method:string,params:unknown):Promise<T>{const result=await request<T>(method,params);if(method==='gateway.suspend.prepare'){entered();await wait;}return result;}};};
  const lease=new NativeUpdateLease(f.store,f.runtime,factory,f.now,f.assistant),pending=lease.acquire(f.job);await enteredPromise;
  const closing=lease.close();finish();assert.equal((await pending)[0].code,'native_unknown');await closing;
  assert.equal(lease.snapshot(f.job).nativeSuspended,false);assert.deepEqual(lease.pendingJobIds(),[f.job]);
  assert.deepEqual(await f.lease.release(f.job),[]);
});

test('real update control has finite authority and repeated configuration preserves the saved record',async t=>{
  const f=setup(t),clients:GatewayClientOptions[]=[],calls:string[]=[];
  const original=f.store.internalWrite.bind(f.store);let writes=0;
  f.store.internalWrite=((key:string,value:unknown)=>{if(key==='gateway:configuration')writes++;return original(key,value);}) as typeof f.store.internalWrite;
  const factory=(options:GatewayClientOptions)=>{clients.push(options);return {start(){},async stopAndWait(){},async request<T>(method:string){calls.push(method);return (method==='models.list'?{models:[]}:{ok:true}) as T;}};};
  const ordinary=new Gateway(f.store,'fixture',factory),control=new Gateway(f.store,'fixture',factory,'update-control');
  t.after(async()=>{await control.stop();await ordinary.stop();});
  const hello=(scopes:string[])=>({protocol:4,features:{methods:['models.list','chat.send','system.info','gateway.suspend.prepare','gateway.suspend.status','gateway.suspend.resume'],events:[]},auth:{scopes},policy:{}}) as unknown as HelloOk;
  await ordinary.configure('ws://127.0.0.1:59999','fixture');await ordinary.configure('ws://127.0.0.1:59999');assert.equal(writes,1);assert.equal(clients.length,2);
  clients[1].onHelloOk?.(hello(['operator.read','operator.write']));control.start();clients[2].onHelloOk?.(hello(['operator.read','operator.admin']));
  await assert.rejects(ordinary.request('gateway.suspend.prepare',{}),/not exposed/);
  await assert.rejects(control.request('chat.send',{}),/not exposed/);
  await assert.rejects(control.request('gateway.suspend.prepare',{requestId:f.job,terminalPolicy:'terminate',drain:false}));
  await assert.rejects(control.request('gateway.suspend.prepare',{requestId:f.job,terminalPolicy:'preserve',drain:true}));
  f.store.setUpdateMaintenanceHeld(false);await assert.rejects(control.request('gateway.suspend.prepare',{requestId:f.job,terminalPolicy:'preserve',drain:false}));
  f.store.setUpdateMaintenanceHeld(true);await control.request('gateway.suspend.prepare',{requestId:f.job,terminalPolicy:'preserve',drain:false});
  await assert.rejects(control.request('gateway.suspend.status',{requestId:f.job}),/own suspension lease/);
  await control.request('gateway.suspend.status',{suspensionId:'our-lease'});
  assert.equal(calls.filter(x=>x==='gateway.suspend.status').length,1);
  await control.request('gateway.suspend.resume',{suspensionId:'our-lease'});assert.equal(calls.filter(x=>x==='gateway.suspend.prepare').length,1);
  await ordinary.configure('ws://127.0.0.1:59999','changed-fixture');assert.equal(writes,2);
});

test('maintenance startup reads actual configuration and native journals without rewriting either',t=>{
  const root=mkdtempSync(join(tmpdir(),'nova-native-startup-')),service=join(root,'service'),runtime=join(root,'runtime');mkdirSync(runtime);mkdirSync(join(runtime,'state','agents','main','agent'),{recursive:true});mkdirSync(join(runtime,'state','state'));
  const configuration={gateway:{bind:'loopback',controlUi:{enabled:false}},agents:{defaults:{heartbeat:{every:'0m'}},entries:{main:{}}},cron:{enabled:false},update:{checkOnStart:false,auto:{enabled:false}},models:{catalogRefresh:{enabled:false}},plugins:{allow:['openai','codex'],entries:{openai:{enabled:true},codex:{enabled:true}}}};
  const path=join(runtime,'openclaw.json');writeFileSync(path,JSON.stringify(configuration));writeFileSync(join(runtime,'edition3-runtime.identity'),'edition3-owned-gateway\n');
  const native=new DatabaseSync(join(runtime,'state','agents','main','agent','openclaw-agent.sqlite'));native.exec('PRAGMA user_version=19;CREATE TABLE session_nodes(status TEXT,entry_json TEXT);CREATE TABLE session_pending_inputs(state TEXT);');native.prepare('INSERT INTO session_nodes VALUES (?,?)').run('done',JSON.stringify({goal:{status:'paused'}}));
  const shared=new DatabaseSync(join(runtime,'state','state','openclaw.sqlite'));shared.exec("PRAGMA user_version=15;CREATE TABLE task_runs(status TEXT,delivery_status TEXT);CREATE TABLE subagent_runs(payload_json TEXT);CREATE TABLE flow_runs(status TEXT);CREATE TABLE delivery_queue_entries(status TEXT);INSERT INTO delivery_queue_entries VALUES ('completed');CREATE TABLE gateway_restart_sentinel(sentinel_key TEXT);INSERT INTO gateway_restart_sentinel VALUES ('revision-floor');CREATE TABLE worker_session_placements(state TEXT);");
  t.after(()=>{native.close();shared.close();rmSync(root,{recursive:true,force:true});});
  const before=readFileSync(path,'utf8');assert.deepEqual(qualifyNativeUpdateStartup(runtime,service),[]);
  native.prepare('UPDATE session_nodes SET entry_json=?').run(JSON.stringify({goal:{status:'active'}}));assert.equal(qualifyNativeUpdateStartup(runtime,service)[0].code,'native_startup_policy');
  native.prepare('UPDATE session_nodes SET entry_json=?').run(JSON.stringify({status:'done',abortedLastRun:true,restartRecoveryRuns:[{runId:'old'}]}));assert.deepEqual(qualifyNativeUpdateStartup(runtime,service),[]);
  native.exec("UPDATE session_nodes SET status='running'");assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);native.exec("UPDATE session_nodes SET status='done'");
  native.prepare('UPDATE session_nodes SET entry_json=?').run('{}');shared.prepare('INSERT INTO task_runs VALUES (?,?)').run('succeeded','pending');assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);shared.exec('DELETE FROM task_runs');
  shared.prepare('INSERT INTO subagent_runs VALUES (?)').run(JSON.stringify({execution:{status:'interrupted'},delivery:{status:'pending'}}));assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);shared.exec('DELETE FROM subagent_runs');
  native.exec("INSERT INTO session_pending_inputs VALUES ('queued')");assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);native.exec('DELETE FROM session_pending_inputs');
  shared.exec("INSERT INTO task_runs VALUES ('succeeded','not_applicable')");assert.deepEqual(qualifyNativeUpdateStartup(runtime,service),[]);
  shared.exec("UPDATE delivery_queue_entries SET status='pending'");assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);shared.exec("UPDATE delivery_queue_entries SET status='completed'");
  shared.exec("INSERT INTO gateway_restart_sentinel VALUES ('current')");assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);shared.exec("DELETE FROM gateway_restart_sentinel WHERE sentinel_key='current'");
  shared.exec("INSERT INTO worker_session_placements VALUES ('reconciling')");assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);shared.exec("UPDATE worker_session_placements SET state='reclaimed'");
  native.exec('PRAGMA user_version=20');assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);native.exec('PRAGMA user_version=19');
  assert.deepEqual(qualifyNativeUpdateStartup(runtime,service),[]);assert.equal(readFileSync(path,'utf8'),before);
  writeFileSync(path,JSON.stringify({...configuration,cron:{enabled:true}}));assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1);
});

for(const [version,agentSchema,sharedSchema] of [['2026.9.6',23,18],['2026.9.8',24,19]] as const)test(`${version} startup accepts only its exact schema pair and settled journals, preserving terminal history`,t=>{
  const root=mkdtempSync(join(tmpdir(),'nova-native-startup-96-')),service=join(root,'service'),runtime=join(root,'runtime');
  mkdirSync(join(runtime,'state','agents','main','agent'),{recursive:true});mkdirSync(join(runtime,'state','state'));
  const config={gateway:{bind:'loopback',controlUi:{enabled:false}},agents:{defaults:{heartbeat:{every:'0m'}},entries:{main:{}}},cron:{enabled:false},update:{checkOnStart:false,auto:{enabled:false}},models:{catalogRefresh:{enabled:false}},plugins:{allow:['openai','codex'],entries:{}}};
  const configPath=join(runtime,'openclaw.json'),agentPath=join(runtime,'state','agents','main','agent','openclaw-agent.sqlite'),sharedPath=join(runtime,'state','state','openclaw.sqlite');
  writeFileSync(configPath,JSON.stringify(config));writeFileSync(join(runtime,'edition3-runtime.identity'),'edition3-owned-gateway\n');
  const agent=new DatabaseSync(agentPath),shared=new DatabaseSync(sharedPath);
  agent.exec("PRAGMA user_version=23;CREATE TABLE session_nodes(status TEXT,entry_json TEXT);CREATE TABLE session_canonical_validation_pending(session_key TEXT);INSERT INTO session_canonical_validation_pending VALUES ('kept');CREATE TABLE session_input_completions(outcome_json TEXT);INSERT INTO session_input_completions VALUES ('{\"error\":\"original outcome\"}');");
  agent.prepare('INSERT INTO session_nodes VALUES (?,?)').run('failed',JSON.stringify({status:'failed',abortedLastRun:true,restartRecoveryRuns:[{runId:'retained'}]}));
  shared.exec("PRAGMA user_version=18;CREATE TABLE node_worker_prepared_workspaces(state TEXT);CREATE TABLE node_worker_launch_cleanup(lineage_settled INTEGER);CREATE TABLE worktree_templates(status TEXT);CREATE TABLE github_repository_publication_requests(status TEXT,effect_state TEXT);CREATE TABLE local_workspace_projections(pending_ref TEXT,pending_target TEXT,paused_runtimes_json TEXT,journal_json TEXT,journal_pack BLOB);CREATE TABLE worker_transcript_commits(state TEXT);INSERT INTO node_worker_prepared_workspaces VALUES ('retired');INSERT INTO node_worker_launch_cleanup VALUES (1);INSERT INTO worktree_templates VALUES ('ready');INSERT INTO github_repository_publication_requests VALUES ('published','observed');INSERT INTO local_workspace_projections VALUES (NULL,NULL,NULL,NULL,NULL);INSERT INTO worker_transcript_commits VALUES ('terminal');");
  t.after(()=>{agent.close();shared.close();rmSync(root,{recursive:true,force:true});});
  agent.exec(`PRAGMA user_version=${agentSchema}`);shared.exec(`PRAGMA user_version=${sharedSchema}`);
  if(version==='2026.9.8'){
    agent.exec("CREATE TABLE session_entry_snapshots(session_key TEXT,snapshot_revision INTEGER,entry_json TEXT);INSERT INTO session_entry_snapshots VALUES ('kept',4,'{\"status\":\"failed\"}');");
    shared.exec("CREATE TABLE user_profile_identities(identity_id TEXT,authorization_id TEXT,authorization_basis_json TEXT);INSERT INTO user_profile_identities VALUES ('retained',NULL,NULL);CREATE TABLE worktrees(gc_protection_json TEXT);INSERT INTO worktrees VALUES ('{\"retained\":true}');");
  }
  const check=()=>qualifyNativeUpdateStartup(runtime,service,undefined,version);
  const before=[configPath,agentPath,sharedPath].map(path=>readFileSync(path));
  assert.deepEqual(check(),[]);assert.deepEqual([configPath,agentPath,sharedPath].map(path=>readFileSync(path)),before);
  assert.equal(qualifyNativeUpdateStartup(runtime,service).length,1,'New schemas require the matching verified runtime version.');
  assert.equal(qualifyNativeUpdateStartup(runtime,service,undefined,'2026.9.9' as never).length,1,'A newer version is never inferred from its schema.');
  shared.exec('PRAGMA user_version=15');assert.equal(check().length,1);shared.exec(`PRAGMA user_version=${sharedSchema}`);
  agent.exec('PRAGMA user_version=19');assert.equal(check().length,1);agent.exec(`PRAGMA user_version=${agentSchema}`);
  for(const [table,column,busy,settled]of [
    ['node_worker_prepared_workspaces','state','bound','retired'],
    ['node_worker_prepared_workspaces','state','retiring','retired'],
    ['node_worker_launch_cleanup','lineage_settled',null,1],
    ['worktree_templates','status','preparing','ready'],
    ['github_repository_publication_requests','status','needs_confirmation','published'],
    ['github_repository_publication_requests','effect_state','dispatched','observed'],
    ['local_workspace_projections','pending_ref','unfinished',null],
    ['local_workspace_projections','journal_json','{}',null],
    ['worker_transcript_commits','state','pending','terminal'],
  ] as [string,string,string|number|null,string|number|null][]){
    shared.prepare(`UPDATE ${table} SET ${column}=?`).run(busy);assert.equal(check().length,1,table+'.'+column);
    shared.prepare(`UPDATE ${table} SET ${column}=?`).run(settled);assert.deepEqual(check(),[]);
  }
  agent.exec("UPDATE session_nodes SET status='running'");assert.equal(check().length,1);
  assert.equal(agent.prepare('SELECT outcome_json FROM session_input_completions').get()?.outcome_json,'{"error":"original outcome"}');
  if(version==='2026.9.8'){
    assert.equal(agent.prepare('SELECT snapshot_revision FROM session_entry_snapshots').get()?.snapshot_revision,4);
    assert.equal(shared.prepare('SELECT authorization_id FROM user_profile_identities').get()?.authorization_id,null);
    assert.equal(shared.prepare('SELECT gc_protection_json FROM worktrees').get()?.gc_protection_json,'{"retained":true}');
  }
});

test('a held startup with unsupported native automation returns status without launching or rewriting configuration',async()=>{
  const root=mkdtempSync(join(tmpdir(),'nova-update-startup-gate-')),entry=join(root,'openclaw.mjs'),previous=process.env.E3_OPENCLAW_ENTRY;
  writeFileSync(join(root,'package.json'),JSON.stringify({name:'openclaw',version:'2026.9.2'}));writeFileSync(entry,"import {writeFileSync} from 'node:fs';writeFileSync('unexpected-launch','yes');");process.env.E3_OPENCLAW_ENTRY=entry;
  const store=new Store(join(root,'app'));const gateway={status:()=>({state:'disconnected',message:'',methods:[],grantedScopes:[],modelAuthReady:false} as AssistantConnection),async configure(){throw Error('must not connect');}};
  const runtime=new ManagedRuntime(store,gateway),native=join(store.directory,'openclaw-runtime'),config=join(native,'openclaw.json');
  try{
    mkdirSync(native,{recursive:true});writeFileSync(config,JSON.stringify({cron:{enabled:true},plugins:{allow:[],entries:{}}}));const original=readFileSync(config,'utf8');store.setUpdateMaintenanceHeld(true);
    const status=await runtime.start();assert.equal(status.state,'error');assert.equal(status.phase,'failed');assert.equal(existsSync(join(native,'unexpected-launch')),false);assert.equal(readFileSync(config,'utf8'),original);
  }finally{await runtime.stop();store.close();if(previous===undefined)delete process.env.E3_OPENCLAW_ENTRY;else process.env.E3_OPENCLAW_ENTRY=previous;rmSync(root,{recursive:true,force:true});}
});
