import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request as httpRequest} from 'node:http';
import {SoftwareUpdates,updateHeartbeatBlockers,type UpdateWorkspace} from '../apps/service/software-updates.js';
import type {UpdateHostView} from '../apps/service/update-host-client.js';
import {startServer} from '../apps/service/http.js';
import type {AssistantTransport} from '../apps/service/gateway.js';

const current='a'.repeat(64),next='b'.repeat(64);
const agent={id:'openclaw',name:'OpenClaw',state:'ready' as const,version:'2026.9.2'};
function setup(){let hold:string|null=null,disconnected=false,view:UpdateHostView={availability:'available',checkedAt:100,release:{candidateId:next,novaVersion:'1.13.0',agentVersion:'2026.9.2',notes:['Update'],downloadBytes:100},installation:{supported:true},holdFor:null};const epoch=randomUUID();const seen:{action:string;value:any}[]=[];
 let suspended:string|null=null;const native={acquire:async(id:string)=>{suspended=id;return [] as {code:string;message:string}[];},release:async(_id:string)=>{suspended=null;return [] as {code:string;message:string}[];},snapshot:(id:string|null)=>({nativeSuspended:!!id&&id===suspended}),pendingJobIds:()=>suspended?[suspended]:[]};
 const workspace:UpdateWorkspace={epoch:()=>epoch,installed:()=>({novaVersion:'1.12.11',candidateId:current,agent}),hold:id=>{hold=id;},heldFor:()=>hold,blockers:()=>[],native};
 const host={async call<T>(action:any,value:any):Promise<T>{seen.push({action,value});if(disconnected)throw Error('disconnected');return structuredClone(view) as T;}};
 return {workspace,host,seen,setView:(value:UpdateHostView)=>{view=value;},disconnect:()=>{disconnected=true;}};
}
test('update maintenance handshake proves native idle before acknowledging its held identity',async()=>{
 const f=setup(),id=randomUUID();let release!:()=>void,entered=false;
 const acquire=f.workspace.native!.acquire;f.workspace.native!.acquire=async(id)=>{entered=true;await new Promise<void>(resolve=>{release=resolve;});return acquire(id);};
 f.setView({availability:'available',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'waiting',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host),reading=updates.refresh();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(entered,true);assert.equal(f.workspace.heldFor(),id);assert.equal(f.seen.length,1);assert.equal(f.seen[0].value.heldFor,null);
 assert.equal(f.seen[0].value.nativeSuspended,false);release();await reading;assert.equal(f.seen[1].value.heldFor,id);assert.equal(f.seen[1].value.nativeSuspended,true);updates.close();
});
test('workspace switch drains the previous heartbeat then atomically fences frontend admission without native hold',async()=>{
 const f=setup();let release!:()=>void;const waiting=new Promise<void>(resolve=>release=resolve);const original=f.host.call;let first=true;
 f.host.call=async<T>(action:any,value:any):Promise<T>=>{if(first){first=false;await waiting;}return original<T>(action,value);};
 const updates=new SoftwareUpdates(f.workspace,f.host),reading=updates.refresh(),switching=updates.prepareWorkspaceSwitch();
 await new Promise(resolve=>setImmediate(resolve));assert.equal(f.seen.length,0);release();await reading;await switching;
 assert.equal(f.seen.length,2);assert.equal(f.seen[1].value.blockers[0].code,'workspace_switch');assert.equal(f.seen[1].value.heldFor,null);
 assert.equal(f.workspace.native!.snapshot(null).nativeSuspended,false);updates.close();
});
test('workspace switch refuses active interface lease, unknown admission and disconnected controller',async()=>{
 for(const view of [{availability:'current',installation:{supported:false,reason:'Interface update'},holdFor:null},
                   {availability:'current',holdFor:null}, {availability:'current',installation:{supported:true}}]) {
  const f=setup(),original=f.host.call;let first=true;f.host.call=async<T>(action:any,value:any):Promise<T>=>{if(first){first=false;return original<T>(action,value);}return view as T;};const updates=new SoftwareUpdates(f.workspace,f.host);
  await assert.rejects(updates.prepareWorkspaceSwitch(),/Finish the current/);assert.equal(f.workspace.heldFor(),null);updates.close();
 }
 const f=setup();f.disconnect();const updates=new SoftwareUpdates(f.workspace,f.host);await assert.rejects(updates.prepareWorkspaceSwitch(),/reconnect/);updates.close();
 const lost=setup(),original=lost.host.call;let initial=true;lost.host.call=async<T>(action:any,value:any):Promise<T>=>{if(initial){initial=false;return original<T>(action,value);}throw Error('Lost root fence acknowledgement.');};
 const uncertain=new SoftwareUpdates(lost.workspace,lost.host);await assert.rejects(uncertain.prepareWorkspaceSwitch(),/selected workspace was kept/);assert.equal(lost.workspace.heldFor(),null);uncertain.close();
});
test('released workspace reservation sends fresh context after any older in-flight heartbeat',async()=>{
 const f=setup();let switching=true,release!:()=>void;f.workspace.blockers=()=>switching?[{code:'recovery',message:'Switching'}]:[];
 const wait=new Promise<void>(resolve=>release=resolve),original=f.host.call;let first=true;
 f.host.call=async<T>(action:any,value:any):Promise<T>=>{if(first){first=false;await wait;}return original<T>(action,value);};
 const updates=new SoftwareUpdates(f.workspace,f.host),reading=updates.refresh();switching=false;const finished=updates.finishWorkspaceSwitch();
 release();await reading;await finished;assert.equal(f.seen[0].value.blockers[0].code,'recovery');assert.deepEqual(f.seen.at(-1)!.value.blockers,[]);updates.close();
});
test('more than thirty busy kinds cannot truncate a reserved switch fence in an interleaved refresh',async()=>{
 const f=setup(),busy=Array.from({length:35},(_,i)=>({code:'ordinary-'+i,message:'Ordinary saved work'}));
 f.workspace.blockers=()=>updateHeartbeatBlockers([...busy,{code:'recovery',message:'Selected workspace transition'}]);
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.prepareWorkspaceSwitch();
 const reserved=f.seen.at(-1)!.value.blockers;assert.equal(reserved[0].code,'workspace_switch');assert.equal(reserved.length,30);
 await updates.refresh();const interleaved=f.seen.at(-1)!.value.blockers;assert.equal(interleaved[0].code,'recovery');assert.equal(interleaved.length,30);updates.close();
});
test('busy native proof releases the temporary hold and reports uncertainty without cancelling work',async()=>{
 const f=setup(),id=randomUUID();f.workspace.native!.acquire=async()=>[{code:'native_unknown',message:'Native work is unknown.'}];
 f.setView({availability:'available',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'waiting',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();assert.equal(f.workspace.heldFor(),null);assert.equal(f.seen[1].value.heldFor,null);assert.equal(f.seen[1].value.blockers[0].code,'native_unknown');updates.close();
});

test('local work releases the temporary hold without awaiting a native round trip',async()=>{
 const f=setup(),id=randomUUID();let probed=false;
 f.workspace.blockers=()=>[{code:'provider',message:'Waiting for mail to finish.'}];
 f.workspace.native!.acquire=async()=>{probed=true;throw Error('Must not pause existing work for this read.');};
 f.setView({availability:'available',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'waiting',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();assert.equal(probed,false);assert.equal(f.workspace.heldFor(),null);assert.equal(f.seen[1].value.blockers[0].code,'provider');updates.close();
});

test('work admitted during native proof is rechecked before the hold is acknowledged',async()=>{
 const f=setup(),id=randomUUID();let entered=false;
 f.workspace.blockers=()=>entered?[{code:'provider',message:'Waiting for current work.'}]:[];
 f.workspace.native!.acquire=async()=>{entered=true;return [];};
 f.setView({availability:'available',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'waiting',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();assert.equal(f.workspace.heldFor(),null);assert.equal(f.seen[1].value.blockers[0].code,'provider');updates.close();
});
test('lost supervisor connection never releases an admitted hold or says up to date',async()=>{
 const f=setup(),id=randomUUID();f.setView({availability:'current',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'checking',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();f.disconnect();await updates.refresh();assert.equal(f.workspace.heldFor(),id);assert.equal(updates.status().availability,'error');assert.equal(updates.status().installation.supported,false);updates.close();
});

test('a confirmed cancelled job keeps local admission held until its native resume is confirmed',async()=>{
 const f=setup(),id=randomUUID();await f.workspace.native!.acquire(id);f.workspace.hold(id);
 const resume=f.workspace.native!.release;f.workspace.native!.release=async()=>[{code:'native_unknown',message:'Resume not yet confirmed.'}];
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();assert.equal(f.workspace.heldFor(),id);
 f.workspace.native!.release=resume;await updates.refresh();assert.equal(f.workspace.heldFor(),null);assert.equal(f.workspace.native!.pendingJobIds().length,0);updates.close();
});

test('restart with an orphaned own native lease reconciles it before clearing local admission',async()=>{
 const f=setup(),id=randomUUID();await f.workspace.native!.acquire(id);
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();assert.equal(f.workspace.native!.pendingJobIds().length,0);assert.equal(f.workspace.heldFor(),null);updates.close();
});

test('a root completion remains checking and refuses another install until local model readiness',async()=>{
 const f=setup(),id=randomUUID();await f.workspace.native!.acquire(id);f.workspace.hold(id);
 f.setView({availability:'current',installation:{supported:true},holdFor:null,job:{id,candidateId:next,state:'completed',message:'Update installed.',requestedAt:0,updatedAt:0}});
 const original=f.workspace.native!.release;let entered!:()=>void,finish!:()=>void;
 const began=new Promise<void>(resolve=>entered=resolve),wait=new Promise<void>(resolve=>finish=resolve);
 f.workspace.native!.release=async()=>{entered();await wait;return [{code:'native_readiness',message:'Checking Assistant access.'}];};
 const updates=new SoftwareUpdates(f.workspace,f.host),reading=updates.refresh();await began;
 assert.equal(updates.status().job?.state,'checking');assert.equal(updates.status().installation.supported,false);
 finish();await reading;assert.equal(f.workspace.heldFor(),id);assert.equal(updates.status().job?.state,'checking');
 await assert.rejects(()=>updates.install({epoch:f.workspace.epoch(),candidateId:next,idempotencyKey:randomUUID(),when:'idle'}),/finish reconnecting/);
 assert.equal(f.seen.some(call=>call.action==='install'),false);
 f.workspace.native!.release=original;await updates.refresh();assert.equal(f.workspace.heldFor(),null);assert.equal(updates.status().job?.state,'completed');updates.close();
});

test('held installation renews its native lease on every heartbeat',async()=>{
 const f=setup(),id=randomUUID(),original=f.workspace.native!.acquire;let count=0;f.workspace.native!.acquire=async(id)=>{count++;return original(id);};
 f.setView({availability:'available',installation:{supported:true},holdFor:id,job:{id,candidateId:next,state:'checking',requestedAt:0,updatedAt:0}});
 const updates=new SoftwareUpdates(f.workspace,f.host);await updates.refresh();await updates.refresh();assert.equal(count,2);assert.equal(f.seen.at(-1)?.value.nativeSuspended,true);updates.close();
});
test('install replay preserves the acknowledged old receipt across a newer authoritative status',async()=>{
 const f=setup(),oldId=randomUUID(),newId=randomUUID();const newView:UpdateHostView={availability:'current',installation:{supported:true},holdFor:null,job:{id:newId,candidateId:'c'.repeat(64),state:'waiting',requestedAt:100,updatedAt:100}};
 f.host.call=async<T>(action:string)=>({ ...newView,...(action==='install'?{job:{id:oldId,candidateId:next,state:'completed',requestedAt:0,updatedAt:50}}:{}) }) as T;
 const updates=new SoftwareUpdates(f.workspace,f.host);const result=await updates.install({epoch:f.workspace.epoch(),candidateId:next,idempotencyKey:randomUUID(),when:'now'});
 assert.equal(result.job?.id,oldId);assert.equal(result.job?.state,'completed');assert.equal(updates.status().job?.id,newId);updates.close();
});
function call(origin:string,path:string,value?:unknown,headers:Record<string,string>={}){return new Promise<{status:number;data:any;cookie?:string}>((resolve,reject)=>{const req=httpRequest(origin+'/api/'+path,{method:value===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Edition3-Client':'1',...headers}},res=>{const chunks:Buffer[]=[];res.on('data',part=>chunks.push(part));res.on('end',()=>resolve({status:res.statusCode!,data:JSON.parse(Buffer.concat(chunks).toString()),cookie:res.headers['set-cookie']?.[0]}));});req.on('error',reject);req.end(value===undefined?undefined:JSON.stringify(value));});}
test('software update endpoints preserve authentication, origin, candidate and epoch guards',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'nova-update-api-')),seen:string[]=[];
 const gateway:AssistantTransport={status:()=>({state:'ready',message:'Fixture',generation:'fixture',methods:[],grantedScopes:[],modelAuthReady:true}),serviceInfo:()=>agent,request:async<T>()=>({})as T,subscribe:()=>()=>{},models:async()=>[],attachmentPolicy:()=>({})};
 const host={async call<T>(action:string):Promise<T>{seen.push(action);return (action==='receipt'?{kind:'missing'}:{availability:'current',receiptLookup:true,installation:{supported:true},holdFor:null}) as T;}};
 const service=await startServer({directory,port:0,gateway,candidateId:current,version:'1.12.11',updateHostClient:host});
 t.after(async()=>{await service.close();rmSync(directory,{recursive:true,force:true});});
 assert.equal((await call(service.origin,'software-update')).status,401);
 const session=await call(service.origin,'session',{}),headers={Cookie:session.cookie!.split(';')[0],'X-Edition3-Candidate':current};
 const status=await call(service.origin,'software-update',undefined,headers);assert.equal(status.status,200);assert.equal(status.data.installed.agent.version,'2026.9.2');assert.equal(status.data.holdFor,undefined);
 assert.equal(status.data.readiness.connection.protocol,'unknown');
 assert(!JSON.stringify(status.data.readiness).includes('fixture'));
 assert.equal((await call(service.origin,'software-update',undefined,{...headers,Origin:'https://hostile.invalid'})).status,403);
 assert.equal((await call(service.origin,'software-update/install',{epoch:service.store.epoch,candidateId:next,idempotencyKey:randomUUID(),when:'now'},{...headers,'X-Edition3-Candidate':next})).status,409);
 assert.equal((await call(service.origin,'software-update/install',{epoch:service.store.epoch,candidateId:next,idempotencyKey:randomUUID(),when:'now'},{...headers,'X-Edition3-Desktop':next})).status,409);
 assert.equal((await call(service.origin,'software-update/check',{epoch:randomUUID()},headers)).status,409);assert.equal(seen.includes('check'),false);
 assert.equal((await call(service.origin,'software-update/check',{epoch:service.store.epoch},headers)).status,200);assert.equal(seen.includes('check'),true);
 const lookup = {epoch:service.store.epoch,candidateId:next,idempotencyKey:randomUUID(),when:'idle'};
 assert.equal((await call(service.origin,'software-update/receipt',lookup)).status,401);
 assert.equal((await call(service.origin,'software-update/receipt',lookup,{...headers,'X-Edition3-Candidate':next})).status,409);
 assert.equal((await call(service.origin,'software-update/receipt',{...lookup,epoch:randomUUID()},headers)).status,409);
 assert.equal(seen.includes('receipt'),false);
 service.store.setUpdateMaintenanceHeld(true);
 const receipt = await call(service.origin,'software-update/receipt',lookup,headers);
 assert.equal(receipt.status,200);assert.deepEqual(receipt.data,{kind:'missing'});
 assert.equal(seen.filter(action=>action==='receipt').length,1);
 assert(!seen.includes('install'));
 assert.equal((await call(service.origin,'commands',{},headers)).data.code,'update_maintenance');
 assert.equal((await call(service.origin,'software-update',undefined,headers)).status,200);
});

test('an unavailable or closed bridge or changed candidate cannot request installation after refresh', async () => {
  for (const reason of ['disconnected','close','candidate']) {
    const f = setup(), updates = new SoftwareUpdates(f.workspace,f.host);
    try {
      await updates.refresh();
      if (reason === 'disconnected') f.disconnect();
      else {
        const original = f.host.call;
        f.host.call = async function<T>(action: string, value: unknown): Promise<T> {
          const reply = await original.call(f.host, action, value);
          if (reason === 'close') updates.close();
          else f.workspace.installed = () => ({novaVersion:'1.13.0',candidateId:next,agent});
          return reply as T;
        };
      }
      await assert.rejects(updates.install({epoch:f.workspace.epoch(),candidateId:next,idempotencyKey:randomUUID(),when:'now'}), /Reconnect/);
      assert(!f.seen.some(x => x.action === 'install'));
      if (reason === 'disconnected') assert.equal(updates.status().disconnected,true);
    } finally { updates.close(); }
  }
});

test('synchronous evidence failure does not permanently pin a failed heartbeat', async () => {
  const f = setup(), updates = new SoftwareUpdates(f.workspace,f.host);
  try {
    f.workspace.blockers = () => { throw new Error('unavailable'); };
    await updates.refresh(); assert.equal(updates.status().installation.supported,false);
    f.workspace.blockers = () => [];
    await updates.refresh(); assert.equal(updates.status().installation.supported,true);
    assert.equal(f.seen.length,1);
  } finally { updates.close(); }
});

test('the latest heartbeat cannot supply a missing or mismatched acknowledgement, even for an identical candidate', async () => {
  const f=setup(), updates=new SoftwareUpdates(f.workspace,f.host), releaseId = 'd'.repeat(64);
  const job={id:randomUUID(),state:'waiting' as const,requestedAt:0,updatedAt:1,candidateId:next};
  try {
    for (const wrong of [undefined,job,{...job,releaseId:'e'.repeat(64)},{...job,releaseId,state:'unknown'},{...job,releaseId,id:undefined}]) {
      f.host.call=async<T>(action:string)=>({availability:'current', installation:{supported:true}, holdFor:null,
        job:action==='install'?wrong:{...job,releaseId}}) as T;
      await assert.rejects(updates.install({epoch:f.workspace.epoch(),candidateId:next,releaseId,idempotencyKey:randomUUID(),when:'idle'}), /did not confirm/);
    }
  } finally { updates.close(); }
});

test('the receipt endpoint verifies its workspace and typed response without a heartbeat, install or provider call', async () => {
  const f=setup(), updates=new SoftwareUpdates(f.workspace,f.host), actions:string[]=[];
  const request={epoch:f.workspace.epoch(),candidateId:next,idempotencyKey:randomUUID(),when:'idle'};
  let result:unknown={kind:'missing'};
  f.host.call=async<T>(action:string)=>{actions.push(action);return result as T;};
  try {
    assert.deepEqual(await updates.receipt(request),result);
    result={kind:'found',candidateId:next,id:randomUUID(),state:'completed',when:'idle'};
    assert.deepEqual(await updates.receipt(request),result);
    for(const patch of [{candidateId:current},{when:'now'},{releaseId:'e'.repeat(64)},{state:'wrong'},{secret:'never'}]) {
      const prev:unknown=result; result={...result as object,...patch};
      await assert.rejects(updates.receipt(request),/could not be verified/); result=prev;
    }
    await assert.rejects(updates.receipt({...request,epoch:randomUUID()}),/changing workspaces/);
    assert.equal(actions.length,7); assert(actions.every(action=>action==='receipt'));
  } finally { updates.close(); }
});
