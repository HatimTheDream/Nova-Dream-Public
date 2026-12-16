import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import type { GatewayClientOptions } from '@openclaw/gateway-client';
import type { HelloOk } from '@openclaw/gateway-protocol/frame-guards';
import type { AssistantConnection } from '../packages/domain/assistant.js';
import { blankRecord } from '../packages/domain/workspace-records.js';
import { HostSchedules, type ScheduleManager } from '../apps/service/host-schedules.js';
import { validScheduleRequest } from '../apps/service/host-schedule-protocol.js';
import { Gateway } from '../apps/service/gateway.js';
import { Store } from '../apps/service/store.js';
import { phoneRouteAllowed } from '../apps/service/phone-policy.js';
import { startServer } from '../apps/service/http.js';

const now=Date.parse('2026-12-15T14:00:00Z');
const sample=(id='briefing')=>({
  id, name:'Morning briefing',agentId:'main',enabled:true,createdAtMs:now-86400000,updatedAtMs:now,configRevision:'one',
  schedule:{kind:'cron',expr:'0 8 * * 1-5',tz:'America/Los_Angeles',staggerMs:60000},
  payload:{kind:'agentTurn',message:'hidden text'},delivery:{mode:'none',to:'hidden address'},
  state:{nextRunAtMs:now+7200000,lastRunAtMs:now-79200000,lastRunStatus:'ok',runningAtMs:undefined as number|undefined},
});
const methods=['cron.status','cron.get','cron.list','cron.runs','cron.update'];
const verify=()=>{};
function nativeFixture(){
  const g:AssistantConnection={state:'ready',url:'ws://127.0.0.1:65530',generation:randomUUID(),message:'',grantedScopes:['operator.read'],methods,protocol:4,modelAuthReady:false};
  const control={...g,grantedScopes:['operator.admin','operator.read']};
  const data={
    jobs:[sample()],version:'2026.9.8',enabled:true,started:0,stopped:0,writes:[] as any[],reads:[] as string[],failure:'',
    afterStart:()=>{},afterRead:(_method:string)=>{},hostRead:undefined as undefined|((method:string,params:any)=>unknown),
  };
  const transport=(managing:boolean):ScheduleManager=>({
    status:()=>structuredClone(managing?control:g),
    serviceInfo:()=>({id:'openclaw',name:'OpenClaw',state:'ready',version:data.version}),
    models:async()=>[],subscribe:()=>()=>{},attachmentPolicy:()=>({}),
    start(){data.started++;data.afterStart();},async stop(){data.stopped++;},
    async request<T>(method:string,params:any){
      assert(validScheduleRequest(method,params,managing));
      const job=data.jobs.find(j=>j.id===params.id);
      if(managing){
        data.writes.push(params);
        if(!job || job.configRevision!==params.expectedConfigRevision || data.failure==='before') throw Error('hidden native error');
        Object.assign(job,params.patch,{updatedAtMs:job.updatedAtMs+1,configRevision:randomUUID()});
        if(data.failure==='after')throw Error('lost confirmation');
        return structuredClone(job) as T;
      }
      data.reads.push(method);
      const raw=data.hostRead?.(method,params)??(method==='cron.status'?{enabled:data.enabled,storePath:'hidden location'}:
        method==='cron.list'?{jobs:data.jobs.slice(params.offset,params.offset+100),total:data.jobs.length}:
        method==='cron.get'?job:{entries:[{jobId:params.id,ts:now-1000,runAtMs:now-3000,status:'ok',durationMs:2000,summary:'hidden result'}]});
      const result=structuredClone(raw);data.afterRead(method);return result as T;
    },
  });
  return {data,g,control,reader:transport(false),create:()=>transport(true)};
}
function setup(t:TestContext){
  const directory=mkdtempSync(join(tmpdir(),'nova-schedule-'));
  const n=nativeFixture();let store=new Store(directory);
  const session=store.session(),device=session.deviceId;
  store.internalWrite('gateway:configuration',{url:n.g.url,generation:n.g.generation,token:'fixture'});
  let service=new HostSchedules(store,n.reader,n.create);
  const restart=async()=>{await service.close();store.close();store=new Store(directory);service=new HostSchedules(store,n.reader,n.create);};
  t.after(async()=>{await service.close();store.close();rmSync(directory,{recursive:true,force:true});});
  const list=(agent?:string)=>service.list(verify,true,agent);
  const common=async()=>{
    const s=await list(),row=s.jobs[0];
    return {host:s.host,epoch:s.epoch,jobId:row.id,review:row.review,requestId:randomUUID()};
  };
  const change=(c:unknown,check=verify)=>service.change(device,c,check);
  const time=async()=>({...await common(),action:'time',time:'10:00',confirmed:true});
  return {...n,device,service,list,common,change,time,restart,store};
}

test('only the original, explicitly linked owner sees a schedule on their profile',async t=>{
  const f=setup(t);
  const a=f.store.mutate(f.device,{kind:'agent',entityId:'agent:'+randomUUID(),epoch:f.store.epoch,expectedRevision:0,
    requestId:randomUUID(),payload:{...blankRecord('agent','UTC'),name:'Planner',position:'Planner'}});
  f.data.jobs.push(sample('same-name'));
  const initial=await f.list();
  assert.equal(initial.jobs.length,2);
  assert.equal((await f.list(a.id)).jobs.length,0);
  assert(!JSON.stringify(initial).includes('hidden'));
  assert.deepEqual(initial.agents,[{id:a.id,name:'Planner',revision:1}]);
  const link={...await f.common(),action:'link',agent:{id:a.id,revision:1}};
  await assert.rejects(f.change({...link,agent:{...link.agent,revision:2}}),/changed/);
  assert.equal((await f.change(link)).status,'linked');
  await f.restart();
  assert.deepEqual((await f.list(a.id)).jobs.map(x=>x.id),['briefing']);
  assert.deepEqual((await f.list()).jobs.map(x=>x.agentId),[a.id,undefined]);
  await assert.rejects(f.change({...link,requestId:randomUUID(),agent:null}),/changed/);
  f.data.jobs[0].agentId='another';
  assert.equal((await f.list(a.id)).jobs.length,0);
  assert.equal(f.data.started,0);assert.equal(f.data.writes.length,0);
});

test('retime one weekday series in its own time zone and preserve native history, payload and stagger',async t=>{
  const f=setup(t),c=await f.time();
  assert.equal((await f.change(c)).status,'confirmed');
  assert.deepEqual(f.data.writes,[{id:'briefing',expectedConfigRevision:'one',patch:{schedule:{kind:'cron',expr:'0 10 * * 1-5',tz:'America/Los_Angeles',staggerMs:60000}}}]);
  assert.equal(f.data.started,1);assert.equal(f.data.stopped,1);
  const item=(await f.list()).jobs[0];assert.equal(item.time,'10:00');assert.equal(item.lastAt,now-79200000);
  const runs=await f.service.history({jobId:c.jobId,host:c.host,review:item.review},verify,true);
  assert.deepEqual(runs,[{at:now-3000,status:'ok',durationMs:2000}]);
  assert.equal(f.data.jobs[0].payload.message,'hidden text');
  await assert.rejects(f.change(c),/changed/);
  assert.equal(f.data.writes.length,1);
});

test('pause and resume need a new review each time, and disabled scheduling never shows a false next run',async t=>{
  const f=setup(t);
  for(const enabled of [false,true]){
    const cmd={...await f.common(),action:'switch',enabled,confirmed:true};
    assert.equal((await f.change(cmd)).status,'confirmed');
    const row=(await f.list()).jobs[0];
    assert.equal(row.enabled,enabled);assert.equal(row.nextAt,enabled?now+7200000:undefined);
  }
  f.data.enabled=false;
  const row=(await f.list()).jobs[0];
  assert.equal(row.canSwitch,false);assert.equal(row.nextAt,undefined);
  await assert.rejects(f.change(await f.time()),/cannot/);
  assert.equal(f.data.writes.length,2);
});

test('a lost response can be confirmed by reading the original job, without resending',async t=>{
  const f=setup(t);f.data.failure='after';
  assert.equal((await f.change(await f.time())).status,'confirmed');
  assert.equal(f.data.writes.length,1);assert.equal(f.data.reads.at(-1),'cron.get');
});
test('unknown native dispatch is retained across restart, including a new request for the same revision',async t=>{
  const f=setup(t);f.data.failure='before';
  const c=await f.time();assert.equal((await f.change(c)).status,'uncertain');
  await f.restart();
  assert.equal((await f.list()).jobs[0].awaiting,true);
  await assert.rejects(f.change(c));await assert.rejects(f.change({...c,requestId:randomUUID()}));
  assert.equal(f.data.writes.length,1);assert.equal(f.data.stopped,1);
});

test('validate before pairing, after pairing and again during reads',async t=>{
  const f=setup(t),c=await f.time();
  const job=f.data.jobs[0];
  for(const patch of [{time:'25:00'},{confirmed:false},{payload:{kind:'command'}},{epoch:randomUUID()},{jobId:'../other'}])
    await assert.rejects(f.change({...c,...patch}));
  assert.equal(f.data.started,0);
  f.data.afterStart=()=>{job.configRevision='two';job.schedule.expr='15 9 * * 1-5';};
  await assert.rejects(f.change(c),/changed/);
  assert.equal(f.data.stopped,1);
  f.control.grantedScopes=['operator.read'];
  await assert.rejects(f.change(await f.time()),/separate/);
  f.control.grantedScopes=['operator.admin'];
  const current=await f.time();let authorized=true;
  f.data.afterStart=()=>{authorized=false;};
  await assert.rejects(f.change(current,()=>{if(!authorized)throw Error('Revoked');}),/Revoked/);
  f.data.afterRead=()=>{f.g.generation=randomUUID();};
  await assert.rejects(f.list(),/changed/);
  assert.equal(f.data.writes.length,0);
});

test('jobs that cannot be verified, active runs and sensitive triggers are protected',async t=>{
  const f=setup(t);
  for(const data of [{configRevision:undefined},{trigger:{}},{pacing:{}},{payload:{kind:'command'}},{delivery:{mode:'webhook'}},
    {schedule:{kind:'stream',command:['hidden command']}},{schedule:{kind:'cron',expr:'* * * * *',tz:'UTC'}},
    {schedule:{kind:'cron',expr:'15 8 * * *',tz:'Invalid/Zone'}},{state:{runningAtMs:now}}]){
    f.data.jobs=[Object.assign(sample(),data)];
    const s=await f.list();assert(!JSON.stringify(s).includes('hidden'));assert(!s.jobs[0].canSwitch);
    await assert.rejects(f.change(await f.time()));
  }
  f.data.jobs=[sample()];
  f.data.version='unqualified';
  await assert.rejects(f.change(await f.time()));
  f.g.grantedScopes=[];
  await assert.rejects(f.list(),/cannot/);
  f.g.grantedScopes=['operator.read'];
  f.store.setUpdateMaintenanceHeld(true);
  await assert.rejects(f.list(),/verify/);
  assert.equal(f.data.started,0);
});

test('paginated inventory rejects duplicate jobs and wrong history instead of mixing sources',async t=>{
  const f=setup(t);f.data.jobs=Array.from({length:101},(_,i)=>sample('job'+i));
  assert.equal((await f.list()).jobs.length,101);
  const {host,jobId,review}=await f.common();
  f.data.jobs[100].id='job1';
  await assert.rejects(f.list(),/changed/);
  f.data.hostRead=method=>method==='cron.runs'?{entries:[{jobId:'other',ts:now}]}:undefined;
  await assert.rejects(f.service.history({host,jobId,review},verify,true),/verify/);
});

test('direct Gateway channel carries reads only, isolated management rejects unrelated methods and fields',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'schedule-gateway-')),store=new Store(directory);
  const sent:string[]=[];
  let options!:GatewayClientOptions;
  const client=(opts:GatewayClientOptions)=>{options=opts;return {start(){},async stopAndWait(){},
    async request<T>(method:string){sent.push(method);return {models:[]} as T;}};};
  const reader=new Gateway(store,'fixture',client),manager=new Gateway(store,'fixture',client,'schedule-control');
  t.after(async()=>{await manager.stop();await reader.stop();store.close();rmSync(directory,{recursive:true,force:true});});
  const hello=(scope:string[])=>options.onHelloOk?.({protocol:4,features:{methods:[...methods,'cron.run','cron.add','cron.remove','models.list','skills.proposals.apply'],events:[]},auth:{scopes:scope}} as unknown as HelloOk);
  await reader.configure('ws://127.0.0.1:65530','fixture');hello(['operator.read','operator.write']);
  await reader.request('cron.status',{});
  const change={id:'briefing',expectedConfigRevision:'one',patch:{enabled:false}};
  await assert.rejects(reader.request('cron.update',change));
  await assert.rejects(reader.request('cron.list',{compact:false}));
  manager.start();hello(['operator.read','operator.admin']);
  for(const method of ['cron.run','cron.add','cron.remove','cron.get','skills.proposals.apply'])await assert.rejects(manager.request(method,change));
  for(const patch of [{enabled:true,payload:{}},{delivery:{}},{name:'X'},{schedule:{kind:'command',command:'hidden'}}])
    await assert.rejects(manager.request('cron.update',{...change,patch}));
  await manager.request('cron.update',change);
  assert.deepEqual(sent.filter(m=>m.startsWith('cron.')),['cron.status','cron.update']);
});

test('authenticated schedule API accepts a confirmed owner change and preserves paired-phone read limits',async t=>{
  const n=nativeFixture(),directory=mkdtempSync(join(tmpdir(),'schedule-http-'));
  const server=await startServer({directory,port:0,gateway:n.reader,scheduleManagerFactory:n.create});
  t.after(async()=>{await server.close();rmSync(directory,{recursive:true,force:true});});
  server.store.internalWrite('gateway:configuration',{generation:n.g.generation,url:n.g.url,token:'fixture'});
  const path='/api/agent-routines/schedules',url=server.origin+path;
  assert(phoneRouteAllowed(path,'GET'));assert(!phoneRouteAllowed(path,'POST'));
  assert(!phoneRouteAllowed(path+'/history','POST'));
  assert.equal((await fetch(url)).status,401);
  const session=await fetch(server.origin+'/api/session',{method:'POST',headers:{'Content-Type':'application/json','X-Edition3-Client':'1'},body:'{}'});
  const cookie=session.headers.get('set-cookie')!.split(';')[0];
  const list=await (await fetch(url,{headers:{cookie}})).json();
  assert.equal(list.jobs[0].time,'08:00');
  const body=JSON.stringify({action:'time',time:'10:00',confirmed:true,requestId:randomUUID(),jobId:'briefing',epoch:list.epoch,host:list.host,review:list.jobs[0].review});
  const send=(extra={})=>fetch(url,{method:'POST',headers:{cookie,'Content-Type':'application/json','X-Edition3-Client':'1',...extra},body});
  assert.equal((await send({origin:'https://other.invalid'})).status,403);
  assert.equal((await send({'X-Edition3-Client':''})).status,403);
  assert.equal(n.data.writes.length,0);
  assert.equal((await (await send()).json()).status,'confirmed');
  assert.equal((await send()).status,409);assert.equal(n.data.writes.length,1);
  assert.equal(server.store.internalList('agent-routines:item:').length,0);
});

test('linked schedule details and history on paired phones are read-only and disappear on unlink',async t=>{
  const f=setup(t);
  const a=f.store.mutate(f.device,{kind:'agent',entityId:'agent:'+randomUUID(),epoch:f.store.epoch,expectedRevision:0,
    requestId:randomUUID(),payload:{...blankRecord('agent','UTC'),name:'Planner',position:'Planner'}});
  f.data.jobs.push(sample('other'));
  const read=()=>f.service.list(verify,false);
  assert.equal((await read()).jobs.length,0);
  const before=await f.common();
  const query=({host,jobId,review}:typeof before)=>({host,jobId,review});
  await assert.rejects(f.service.history(query(before),verify,false),/cannot/);
  await f.change({...before,action:'link',agent:{id:a.id,revision:1}});
  const phone=await read();
  assert.equal(phone.editable,false);
  assert.deepEqual(phone.agents,[]);
  assert.equal(phone.jobs.length,1);
  const [item]=phone.jobs;
  assert.equal(item.id,'briefing');assert.equal(item.nativeAgent,undefined);
  assert.equal(item.canSwitch,false);assert.equal(item.canRetime,false);
  const linked=await f.common();
  assert.equal((await f.service.history(query(linked),verify,false)).length,1);
  await f.change({...linked,action:'link',agent:null});
  await assert.rejects(f.service.history(query(linked),verify,false),/changed/);
  assert.equal((await read()).jobs.length,0);
});

test('host credential rotation, owner changes and concurrent submissions fail closed',async t=>{
  const f=setup(t),old=await f.time();
  f.store.internalWrite('gateway:configuration',{generation:f.g.generation,url:f.g.url,token:'rotated'});
  await assert.rejects(f.change(old),/changed/);
  const next=await f.time();
  const requests=await Promise.allSettled([f.change(next),f.change({...next,requestId:randomUUID()})]);
  assert.deepEqual(requests.map(r=>r.status),['fulfilled','rejected']);
  assert.equal(f.data.writes.length,1);assert.equal(f.data.stopped,1);
  const c=await f.common();
  f.data.jobs[0].agentId='other';
  await assert.rejects(f.change({...c,action:'switch',enabled:false,confirmed:true}),/changed/);
  assert.equal(f.data.writes.length,1);
});

test('retain the wall time through a DST boundary, no fabricated runs for missed work',async t=>{
  const f=setup(t),job=f.data.jobs[0];
  job.schedule.expr='0 8 * * *';
  job.state.lastRunAtMs=Date.parse('2027-03-13T16:00:00Z');
  job.state.lastRunStatus='skipped';
  job.state.nextRunAtMs=Date.parse('2027-03-14T15:00:00Z');
  const item=(await f.list()).jobs[0];
  assert.equal(item.nextAt!-item.lastAt!,23*3600000);
  assert.equal(item.lastStatus,'skipped');assert.equal(f.data.started,0);
  assert.equal((await f.change(await f.time())).status,'confirmed');
  assert.equal(f.data.writes[0].patch.schedule.expr,'0 10 * * *');
  assert.equal(f.data.writes[0].patch.schedule.tz,'America/Los_Angeles');
  assert.equal(f.store.internalList('agent-routines:item:').length,0);
});
