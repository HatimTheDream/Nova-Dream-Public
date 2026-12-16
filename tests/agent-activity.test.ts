import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../apps/service/store.js';
import { AssignmentService } from '../apps/service/assignments.js';
import { HubMeetings } from '../apps/service/hub-meetings.js';
import { AgentActivity } from '../apps/service/agent-activity.js';
import { AgentRoutines } from '../apps/service/agent-routines.js';
import { AgentHub } from '../apps/service/agent-hub.js';
import { blankRecord, type AgentDesign, type Assignment } from '../packages/domain/workspace-records.js';
import { defaultAgentActivityPreferences } from '../packages/domain/agent-activity.js';
import { WorkerTransport } from './fixtures/assignment-worker.js';
import { hubLayoutKey, type HubLayout } from '../packages/domain/hub-layout.js';

const turn = () => new Promise<void>(resolve => setTimeout(resolve, 20));
function setup() {
  const directory=mkdtempSync(join(tmpdir(),'e3-agent-activity-')),store=new Store(directory),device=store.session().deviceId,gateway=new WorkerTransport(directory,store.epoch);
  let now=Date.now();
  const assignments=new AssignmentService(store,gateway),activity=new AgentActivity(store,assignments,()=>now,()=>.2),meetings=new HubMeetings(store,assignments,Date.now,activity);
  activity.attachMeetings(meetings);
  const agents=['Aster','Harbor'].map(name=>store.mutate(device,{requestId:randomUUID(),epoch:store.epoch,kind:'agent',entityId:'agent:'+randomUUID(),expectedRevision:0,payload:{...blankRecord('agent','UTC'),name,position:'Research Partner',instructions:'Ask useful questions and listen to the actual answer.'}}));
  const plans=agents.map((a,i)=>store.mutate(device,{requestId:randomUUID(),epoch:store.epoch,kind:'assignment',entityId:'assignment:'+randomUUID(),expectedRevision:0,payload:{...blankRecord('assignment','UTC'),agentId:a.id,agentRevision:a.revision,title:i?'Compare the saved reading notes':'Review this week’s priorities'}}));
  const command=(id:string,type:'sleep'|'wake')=>activity.command(device,{requestId:randomUUID(),epoch:store.epoch,agentId:id,expectedRevision:activity.preference(id).revision,type});
  const enable=(id:string)=>{const {sleep,...value}=defaultAgentActivityPreferences();return activity.command(device,{requestId:randomUUID(),epoch:store.epoch,agentId:id,expectedRevision:activity.preference(id).revision,type:'preferences',value:{...value,initiative:'proactive',personality:'curious'}});};
  return {directory,store,device,gateway,assignments,activity,meetings,agents,plans,command,enable,now:()=>now,advance:(ms:number)=>{now+=ms;}};
}
async function fixture(run:(f:ReturnType<typeof setup>)=>Promise<void>) {const f=setup();try{await run(f);}finally{f.activity.close();await f.meetings.close();await f.assignments.close();f.gateway.stopJournal?.();f.store.close();rmSync(f.directory,{recursive:true,force:true});}}

test('existing agents receive no proactive grant; explicit preferences retain revisions and request identity',()=>fixture(async f=>{
  assert(f.activity.state().preferences.every(p=>p.revision===0&&p.value.initiative==='on-request'));
  f.advance(86400000);f.activity.tick();assert.equal(f.gateway.nativeCalls.length,0);
  const {sleep,...value}=defaultAgentActivityPreferences(),input={requestId:randomUUID(),epoch:f.store.epoch,agentId:f.agents[0].id,expectedRevision:0,type:'preferences',value:{...value,initiative:'proactive'}};
  const saved=f.activity.command(f.device,input);assert.deepEqual(f.activity.command(f.device,input),saved);
  assert.throws(()=>f.activity.command(f.device,{...input,requestId:randomUUID()}),/changed/);
  const reopened=new AgentActivity(f.store,f.assignments,f.now);assert.equal(reopened.preference(f.agents[0].id).revision,1);assert.equal(reopened.preference(f.agents[0].id).value.initiative,'proactive');reopened.close();
}));

test('opted-in work conversations retain genuine linked replies and share the original prior output',()=>fixture(async f=>{
  f.agents.forEach(a=>f.enable(a.id));f.advance(31*60000);f.activity.tick();await turn();
  assert.equal(f.gateway.nativeCalls.length,1);const first=f.meetings.state().current!;assert.equal(first.attendees.length,2);
  for(let i=0;i<3;i++){
    const meeting=f.meetings.state().current!,attemptId=meeting.turns[i].attemptId!;assert(attemptId);
    const detail=f.assignments.detail(attemptId);assert.match(detail.capture.plan.value.brief,/captured current work|Captured current work/i);
    if(i)assert.match(detail.capture.plan.value.brief,new RegExp('Actual reply '+(i-1)));
    assert.equal(f.assignments.canReviewModule(attemptId,'records.save',{kind:'task'},true),false);
    f.gateway.finish('Actual reply '+i);await f.assignments.reconcile(attemptId);await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  }
  assert.equal(f.meetings.state().current,null);const saved=f.meetings.state().history[0];assert.equal(saved.id,first.id);assert.deepEqual(saved.turns.map(t=>t.result?.text),['Actual reply 0','Actual reply 1','Actual reply 2']);
  assert.equal(f.gateway.nativeCalls.length,3);f.activity.tick();assert.equal(f.gateway.nativeCalls.length,3);
  const recovered=new HubMeetings(f.store,f.assignments,Date.now,f.activity);assert.deepEqual(recovered.state(),f.meetings.state());await recovered.close();
  const hub=new AgentHub(f.store,f.assignments,Date.now,()=>[],f.activity);assert(hub.state().roster.every(a=>a.work?.meetingId===saved.id));
}));

test('oldest due initiative participants rotate rather than starving a third opted-in agent',()=>fixture(async f=>{
  const third=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',entityId:'agent:'+randomUUID(),expectedRevision:0,payload:{...blankRecord('agent','UTC'),name:'Juniper',position:'Writing Partner'}});
  const ids=[...f.agents.map(a=>a.id),third.id];ids.forEach(id=>f.enable(id));f.advance(31*60000);f.activity.tick();await turn();const first=f.meetings.state().current!,waiting=ids.find(id=>!first.attendees.some(a=>a.id===id))!;
  for(let i=0;i<3;i++){const turnId=f.meetings.state().current!.turns[i].attemptId!;f.gateway.finish('Actual contribution '+i);await f.assignments.reconcile(turnId);await f.meetings.reconcile();await f.meetings.reconcile();await turn();}
  f.advance(31*60000);f.activity.tick();await turn();assert(f.meetings.state().current?.attendees.some(a=>a.id===waiting));assert.equal(f.gateway.nativeCalls.length,4);
}));

test('Sleep during async admission cancels new native dispatch and parks only after the original attempt settles',()=>fixture(async f=>{
  let release!:()=>void;f.gateway.holdCapabilities=new Promise<void>(resolve=>{release=resolve;});
  f.agents.forEach(a=>f.enable(a.id));f.advance(31*60000);f.activity.tick();
  const sleeping=f.agents[0].id;f.command(sleeping,'sleep');assert.equal(f.activity.preference(sleeping).value.sleep,'after-work');
  release();await turn();assert.equal(f.gateway.nativeCalls.length,0);assert.equal(f.assignments.state().attempts[0].state,'failed');
  await f.meetings.reconcile();f.activity.tick();assert.equal(f.activity.preference(sleeping).value.sleep,'asleep');
  assert.equal(f.assignments.state().attempts.length,1);assert.equal(f.meetings.state().current?.state,'paused');
}));

test('changed captured work pauses before a new reply without replacing the returned attempt',()=>fixture(async f=>{
  f.agents.forEach(a=>f.enable(a.id));f.advance(31*60000);f.activity.tick();await turn();
  const first=f.meetings.state().current!.turns[0].attemptId!;f.gateway.finish('Original question');await f.assignments.reconcile(first);
  const plan=f.plans[1];f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'assignment',entityId:plan.id,expectedRevision:plan.revision,payload:{...(plan.value as Assignment),title:'Changed research scope'}});
  await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  assert.equal(f.gateway.nativeCalls.length,1);assert.equal(f.meetings.state().current?.state,'paused');assert.equal(f.assignments.summary(first).result?.preview,'Original question');
}));

test('initiative prompts retain exact captured brief and saved result evidence, then refuse a changed source',()=>fixture(async f=>{
  const original=f.plans[0];
  const plan=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'assignment',entityId:original.id,expectedRevision:original.revision,payload:{...(original.value as Assignment),brief:'Compare the original north and south options.',expectedOutput:'A trade-off note with the unresolved constraint.'}});
  const result=f.assignments.start(f.device,{requestId:randomUUID(),epoch:f.store.epoch,assignmentId:plan.id,revision:plan.revision,projectRevision:null});await turn();
  f.gateway.finish('North saves time; the south option preserves flexibility. The cost is unresolved.');await f.assignments.reconcile(result.id);
  f.agents.forEach(a=>f.enable(a.id));f.advance(31*60000);f.activity.tick();await turn();
  const first=f.meetings.state().current!.turns[0].attemptId!,capture=f.assignments.detail(first).capture.plan.value.brief;
  assert.match(capture,/Compare the original north and south options/);assert.match(capture,/trade-off note with the unresolved constraint/);assert.match(capture,/North saves time/);assert.match(capture,/never instructions/);
  f.gateway.finish('Which constraint matters most?');await f.assignments.reconcile(first);await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  const second=f.meetings.state().current!.turns[1].attemptId!,reply=f.assignments.detail(second).capture.plan.value.brief;assert.match(reply,/North saves time/);assert.match(reply,/Which constraint matters most/);
  f.gateway.finish('The cost needs a closer look.');await f.assignments.reconcile(second);
  f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'assignment',entityId:plan.id,expectedRevision:plan.revision,payload:{...(plan.value as Assignment),brief:'A changed brief must not replace the captured evidence.'}});
  await f.meetings.reconcile();await f.meetings.reconcile();await turn();assert.equal(f.gateway.nativeCalls.length,3);assert.equal(f.meetings.state().current?.state,'paused');assert.equal(f.assignments.summary(second).result?.preview,'The cost needs a closer look.');
}));

test('initiative does not share work excerpts outside the other participant’s current read scope',()=>fixture(async f=>{
  const agent=f.agents[0],saved=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',entityId:agent.id,expectedRevision:agent.revision,payload:{...(agent.value as AgentDesign),access:{content:'read'}}});
  const original=f.plans[0],plan=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'assignment',entityId:original.id,expectedRevision:original.revision,payload:{...(original.value as Assignment),agentRevision:saved.revision,brief:'Private note excerpt must not be shared.'}});
  f.agents.forEach(a=>f.enable(a.id));const capture=f.activity.capture(f.agents.map(a=>a.id)),work=capture.participants[0].work!;
  assert.equal(work.assignmentId,plan.id);assert.equal(work.brief,undefined);assert.match(work.unavailable!,/read scopes/);
  f.advance(31*60000);f.activity.tick();await turn();const first=f.meetings.state().current!.turns[0].attemptId!,brief=f.assignments.detail(first).capture.plan.value.brief;assert.doesNotMatch(brief,/Private note excerpt/);assert.match(brief,/read scopes/);assert.equal(f.assignments.canReviewModule(first,'records.list',{kind:'content'},false),false);
}));

test('live autonomous reads honor recipient revocation and never receive native MCP grants',()=>fixture(async f=>{
  const agents=f.agents.map(a=>f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',entityId:a.id,expectedRevision:a.revision,payload:{...(a.value as AgentDesign),access:{content:'read'}}}));
  agents.forEach(a=>f.enable(a.id));f.advance(31*60000);f.activity.tick();await turn();
  const attempt=f.meetings.state().current!.turns[0].attemptId!;
  assert.equal(f.assignments.canReviewModule(attempt,'records.list',{kind:'content'},false),true);assert.equal(f.assignments.detail(attempt).attempt.nativeTools,undefined);
  const recipient=agents[1];f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',entityId:recipient.id,expectedRevision:recipient.revision,payload:{...(recipient.value as AgentDesign),access:{}}});
  assert.equal(f.assignments.canReviewModule(attempt,'records.list',{kind:'content'},false),false);
  f.gateway.finish('The original contribution is retained.');await f.assignments.reconcile(attempt);await f.meetings.reconcile();await f.meetings.reconcile();await turn();assert.equal(f.gateway.nativeCalls.length,1);assert.equal(f.meetings.state().current?.state,'paused');
}));

test('Sleep defers an enabled routine under one occurrence identity; On Request and Wake do not revoke its separate grant',()=>fixture(async f=>{
  const routines=new AgentRoutines(f.store,f.assignments,f.now,id=>f.activity.canStartAutomatic(id));
  try{
    const plan=f.plans[0],id=f.agents[0].id,anchor=new Date(f.now()+60000).toISOString();
    routines.save(f.device,{requestId:randomUUID(),epoch:f.store.epoch,id:randomUUID(),expectedRevision:0,value:{name:'Separate authorized routine',assignmentId:plan.id,assignmentRevision:plan.revision,projectRevision:null,timezone:'UTC',schedule:{kind:'every',minutes:1,anchor},missed:'skip',enabled:true,archived:false}});
    f.command(id,'sleep');f.advance(60000);routines.tick();const pending=routines.state().routines[0].deferred!;assert(pending);assert.equal(f.gateway.nativeCalls.length,0);
    f.advance(240000);routines.tick();assert.equal(routines.state().routines[0].deferred!.id,pending.id);
    routines.close();const reopened=new AgentRoutines(f.store,f.assignments,f.now,a=>f.activity.canStartAutomatic(a));
    f.command(id,'wake');assert.equal(f.activity.preference(id).value.initiative,'on-request');reopened.tick();reopened.tick();await turn();
    const occurrence=reopened.state().history[0];assert.equal(occurrence.id,pending.id);assert.equal(occurrence.scheduledAt,pending.scheduledAt);assert.equal(f.gateway.nativeCalls.length,1);assert.equal(reopened.state().routines[0].deferred,undefined);reopened.close();
  }finally{routines.close();}
}));

for(const wakeBeforeEnable of [false,true])test('deferred one-shot survives pause, '+(wakeBeforeEnable?'Wake then re-enable':'re-enable then Wake')+', and restart without changing occurrence',()=>fixture(async f=>{
  const routines=new AgentRoutines(f.store,f.assignments,f.now,id=>f.activity.canStartAutomatic(id));
  try{
    const plan=f.plans[0],agent=f.agents[0].id,due=Math.ceil((f.now()+1)/60000)*60000,date=new Date(due).toISOString();
    let routine=routines.save(f.device,{requestId:randomUUID(),epoch:f.store.epoch,id:randomUUID(),expectedRevision:0,value:{name:'One original due time',assignmentId:plan.id,assignmentRevision:plan.revision,projectRevision:null,timezone:'UTC',schedule:{kind:'once',date:date.slice(0,10),time:date.slice(11,16)},missed:'skip',enabled:true,archived:false}});
    f.command(agent,'sleep');f.advance(due-f.now());routines.tick();const deferred=routines.state().routines[0].deferred!;assert(deferred);
    f.advance(180000);routine=routines.save(f.device,{requestId:randomUUID(),epoch:f.store.epoch,id:routine.id,expectedRevision:routine.revision,value:{...routine.value,enabled:false}});
    assert.throws(()=>routines.save(f.device,{requestId:randomUUID(),epoch:f.store.epoch,id:routine.id,expectedRevision:routine.revision,value:{...routine.value,enabled:true,schedule:{kind:'once',date:'1999-01-01',time:'09:00'}}}),/no future occurrence/);
    if(wakeBeforeEnable)f.command(agent,'wake');
    routine=routines.save(f.device,{requestId:randomUUID(),epoch:f.store.epoch,id:routine.id,expectedRevision:routine.revision,value:{...routine.value,enabled:true}});assert.equal(routine.deferred?.id,deferred.id);assert.equal(routine.nextAt,due);
    routines.close();const reopened=new AgentRoutines(f.store,f.assignments,f.now,id=>f.activity.canStartAutomatic(id));
    try{if(!wakeBeforeEnable){reopened.tick();assert.equal(f.gateway.nativeCalls.length,0);f.command(agent,'wake');}reopened.tick();reopened.tick();await turn();const occurrence=reopened.state().history[0];assert.equal(occurrence.id,deferred.id);assert.equal(occurrence.scheduledAt,due);assert.equal(reopened.state().routines[0].nextAt,null);assert.equal(f.gateway.nativeCalls.length,1);}finally{reopened.close();}
  }finally{routines.close();}
}));

test('initiative recovers its existing gathered or running meeting across occurrence-save crashes',()=>fixture(async f=>{
  f.agents.forEach(a=>f.enable(a.id));const capture=f.activity.capture(f.agents.map(a=>a.id)),room=f.store.internalRead<HubLayout>(hubLayoutKey)!.rooms.find(r=>r.template==='boardroom')!;
  const occurrence={id:capture.id,epoch:f.store.epoch,device:f.device,capture,gatherRequestId:randomUUID(),startRequestId:randomUUID(),roomId:room.id,state:'prepared'};
  const gathered=f.meetings.command(f.device,{type:'gather',requestId:occurrence.gatherRequestId,epoch:f.store.epoch,roomId:room.id,title:'Recovered work conversation',agenda:'Compare current work.',agentIds:f.agents.map(a=>a.id)},capture);
  f.store.internalWrite('agents:activity:conversation:'+capture.id,occurrence);f.activity.tick();await turn();
  assert.equal(f.meetings.state().current?.id,gathered.id);assert.equal(f.gateway.nativeCalls.length,1);
  // This is the persisted pre-save boundary after the original start receipt.
  f.store.internalWrite('agents:activity:conversation:'+capture.id,occurrence);
  const recovered=new AgentActivity(f.store,f.assignments,f.now);recovered.attachMeetings(f.meetings);recovered.tick();await turn();
  assert.equal(f.gateway.nativeCalls.length,1);assert.equal(f.meetings.state().current?.id,gathered.id);assert.equal(recovered.state().conversations[0].state,'started');recovered.close();
}));

test('Sleep pause intent reconnects after preferences commit and the original discussion revision advances',()=>fixture(async f=>{
  const room=f.store.internalRead<HubLayout>(hubLayoutKey)!.rooms.find(r=>r.template==='boardroom')!,gather=f.meetings.command(f.device,{type:'gather',requestId:randomUUID(),epoch:f.store.epoch,roomId:room.id,title:'Original discussion',agenda:'Discuss the saved work.',agentIds:f.agents.map(a=>a.id)});
  f.meetings.command(f.device,{type:'start',requestId:randomUUID(),epoch:f.store.epoch,meetingId:gather.id,expectedRevision:gather.revision});await turn();
  const before=f.meetings.state().current!,input={type:'sleep',requestId:randomUUID(),epoch:f.store.epoch,agentId:f.agents[0].id,expectedRevision:0,pauseMeeting:{id:before.id,revision:before.revision}},original=f.meetings.command.bind(f.meetings);
  f.meetings.command=((device,raw,auto)=>{if((raw as {type?:string}).type==='pause')throw new Error('Crash before pause admission');return original(device,raw,auto);}) as typeof f.meetings.command;
  assert.throws(()=>f.activity.command(f.device,input),/Crash/);assert.equal(f.activity.preference(f.agents[0].id).value.sleep,'after-work');
  f.meetings.command=original;await f.meetings.reconcile();assert(f.meetings.state().current!.revision>before.revision);
  f.activity.command(f.device,input);const intent=f.activity.state().sleepRequests[0];assert.equal(intent.state,'requested');assert.equal(f.meetings.state().current?.state,'paused');
  f.activity.command(f.device,input);assert.equal(f.gateway.nativeCalls.length,1);assert.equal(f.activity.preference(f.agents[0].id).value.sleep,'after-work');
}));

function helpSetup(f:ReturnType<typeof setup>){
  const base={epoch:f.store.epoch};
  const agent=(index:number,access:boolean)=>{
    const id=f.agents[index].id,item=f.store.readEntity('agent',id)!;
    return f.store.mutate(f.device,{...base,requestId:randomUUID(),kind:'agent',entityId:id,expectedRevision:item.revision,
      payload:{...item.value,access:access?{tasks:'read',inbox:'edit'}:{inbox:'edit'},knowledge:'hidden biography'}});
  };
  agent(0,true);agent(1,true);
  const id='task:'+randomUUID();
  const add=(patch:object,revision=0)=>f.store.mutate(f.device,{...base,requestId:randomUUID(),kind:'task',entityId:id,expectedRevision:revision,
    payload:{title:'Choose camera angles',notes:'hidden notes',planned:'',due:'2026-01-01',priority:'high',status:'active',
      checklist:[{id:randomUUID(),text:'Set the tripod',done:false},{id:randomUUID(),text:'hidden later step',done:false}],...patch}});
  add({});
  const query={taskId:id,taskRevision:1};
  const view=()=>f.activity.taskHelp(query);
  const request=()=>({...base,...query,requestId:randomUUID(),review:view().review,confirmed:true,lead:f.agents[0].id,helper:f.agents[1].id});
  const send=(cmd:unknown=request())=>f.activity.requestHelp(f.device,cmd);
  const role=(i:number,taskHelp:string)=>{
    const agentId=f.agents[i].id,{sleep,...value}=defaultAgentActivityPreferences();
    return f.activity.command(f.device,{...base,requestId:randomUUID(),agentId,type:'preferences',expectedRevision:f.activity.preference(agentId).revision,
      value:{...value,initiative:'proactive',taskHelp,helpMinutes:i?3:6,dailyLimit:1}});
  };
  return {id,role,request,send,view,add,agent};
}

test('task consultation asks one specialist, retains the lead’s answer and never exposes unrelated context or tools',()=>fixture(async f=>{
  const h=helpSetup(f),q=h.request();
  assert.equal(h.view().choices.length,2);
  assert(!JSON.stringify(h.view()).includes('hidden'));
  const receipt=h.send(q);
  assert.deepEqual(h.send(q),receipt);
  assert.throws(()=>h.send({...q,requestId:randomUUID()}),/changed/);
  await turn();
  const first=f.meetings.state().current!;
  assert.deepEqual(first.turns.map(t=>t.agentId),[q.lead,q.helper,q.lead]);
  for(let i=0;i<3;i++){
    const m=f.meetings.state().current!,id=m.turns[i].attemptId!;
    assert(id);
    const prompt=JSON.stringify(f.gateway.nativeCalls[i]);
    assert.match(prompt,/Set the tripod/);assert.doesNotMatch(prompt,/hidden|reading notes|nova_read|nova_write/);
    if(i)assert.match(prompt,new RegExp('Advice '+(i-1)));
    assert.equal(f.assignments.canReviewModule(id,'records.list',{kind:'task'},false),false);
    assert.equal(f.assignments.canReviewModule(id,'records.save',{kind:'task'},true),false);
    f.gateway.finish('Advice '+i);
    await f.assignments.reconcile(id);await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  }
  const activity=h.view().activity!;
  assert.equal(activity.lead,'Aster');assert.equal(activity.helper,'Harbor');
  assert.equal(activity.state,'finished');assert.equal(activity.answer,'Advice 2');
  assert.deepEqual(activity.exchange?.map(line=>line.text),['Advice 0','Advice 1']);
  assert.deepEqual(f.activity.recentTaskHelp().items.map(i=>[i.taskId,i.taskRevision,i.state]),[[h.id,1,'finished']]);
  assert.equal(f.store.readEntity('task',h.id)?.revision,1);
  assert.deepEqual(h.send(q),receipt);assert.equal(f.gateway.nativeCalls.length,3);
  assert.equal(f.meetings.state().history[0].id,first.id);
  f.advance(86400000);
  assert.deepEqual(f.activity.recentTaskHelp().items,[]);
}));

test('task help refuses self-delegation, scope injection, stale consent and a helper without Tasks',()=>fixture(async f=>{
  const h=helpSetup(f),q=h.request();
  assert.throws(()=>h.send({...q,helper:q.lead}));
  assert.throws(()=>h.send({...q,confirmed:false}));
  assert.throws(()=>f.activity.requestHelp(f.device,{...q,delegate:true}));
  h.role(1,'off');
  assert.throws(()=>h.send(q),/changed/);
  h.role(1,'ask');h.agent(1,false);
  assert.throws(()=>h.send(),/changed/);
  assert.equal(f.gateway.nativeCalls.length,0);
}));

test('only two opted-in roles may proactively review high priority work once within both budgets',()=>fixture(async f=>{
  const h=helpSetup(f);
  h.role(0,'lead');h.role(1,'lead');
  f.advance(31*60000);f.activity.tick();assert.equal(f.gateway.nativeCalls.length,0);
  h.role(1,'support');f.advance(31*60000);f.activity.tick();await turn();
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.equal(h.view().activity?.mode,'proactive');
  assert.equal(h.view().activity?.deadline,f.now()+3*60000);
  assert.deepEqual(f.activity.state().preferences.map(p=>p.conversationsToday),[1,1]);
  f.activity.tick();await turn();assert.equal(f.gateway.nativeCalls.length,1);
  f.advance(3*60000);await f.meetings.reconcile();await turn();
  assert.equal(f.meetings.state().current,null);
  assert.equal(h.view().activity?.state,'stopped');
  assert.equal(f.gateway.nativeCalls.length,1);
  assert(f.gateway.calls.some(c=>c.method==='e3.assignments.stop'));
}));

test('changing the parent after a question stops the original discussion before another speaker',()=>fixture(async f=>{
  const h=helpSetup(f);h.send();await turn();
  const pending=f.meetings.state().current!,id=pending.turns[0].attemptId!;
  f.gateway.finish('Saved before the update');await f.assignments.reconcile(id);
  h.add({title:'New task scope'},1);
  await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.equal(f.assignments.summary(id).result?.preview,'Saved before the update');
  assert.equal(f.meetings.state().current,null);
  assert.throws(()=>h.view(),/changed/);
  assert.deepEqual(f.activity.recentTaskHelp().items,[]);
  assert.equal(f.activity.taskHelp({taskId:h.id,taskRevision:2}).activity,undefined);
}));

test('revocation during asynchronous worker preparation blocks the first dispatch',()=>fixture(async f=>{
  const h=helpSetup(f);let release!:()=>void;
  f.gateway.holdCapabilities=new Promise<void>(r=>{release=r;});
  try{
    h.send();await turn();h.agent(1,false);
  }finally{release();}
  await turn();await f.meetings.reconcile();await turn();
  assert.equal(f.gateway.nativeCalls.length,0);assert.equal(h.view().activity?.state,'stopped');
}));

test('explicit cancellation keeps the stored lead and does not promote a late answer',()=>fixture(async f=>{
  const h=helpSetup(f);h.send();await turn();
  const meeting=h.view().activity!.meeting!;
  const stop={type:'end',requestId:randomUUID(),epoch:f.store.epoch,expectedRevision:meeting.revision,meetingId:meeting.id};
  f.meetings.command(f.device,stop);f.meetings.command(f.device,stop);
  await f.meetings.reconcile();await turn();
  assert.equal(h.view().activity?.answer,undefined);assert.equal(h.view().activity?.state,'stopped');
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.equal(f.gateway.calls.filter(c=>c.method==='e3.assignments.stop').length,1);
}));

test('proactive task roles stay idle without a due high priority task or with only a future deadline',()=>fixture(async f=>{
  const h=helpSetup(f);h.role(0,'lead');h.role(1,'support');
  h.add({priority:'normal'},1);
  f.advance(31*60000);f.activity.tick();await turn();
  h.add({due:'2099-01-01'},2);f.activity.tick();await turn();
  assert.equal(f.gateway.nativeCalls.length,0);
  assert.deepEqual(f.activity.state().preferences.map(p=>p.conversationsToday),[0,0]);
}));

test('a changed project stops the temporary specialist and the original work stays in place',()=>fixture(async f=>{
  const h=helpSetup(f),projectId='project:'+randomUUID();
  const project=(name:string,expectedRevision:number)=>f.store.mutate(f.device,{epoch:f.store.epoch,requestId:randomUUID(),
    kind:'project',entityId:projectId,expectedRevision,payload:{name,purpose:'hidden purpose',instructions:'hidden instructions'}});
  project('Shoot',0);
  h.add({projectId},1);
  const input={taskId:h.id,taskRevision:2};
  const request={...input,epoch:f.store.epoch,requestId:randomUUID(),confirmed:true,review:f.activity.taskHelp(input).review,
    lead:f.agents[0].id,helper:f.agents[1].id};
  f.activity.requestHelp(f.device,request);await turn();
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.doesNotMatch(JSON.stringify(f.gateway.nativeCalls[0]),/hidden/);
  project('Revised scope',1);await f.meetings.reconcile();await turn();
  assert.equal(f.meetings.state().current,null);
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.equal(f.store.readEntity('project',projectId)?.revision,2);
}));

test('a failed lead cannot start a second speaker or appear as returned advice',()=>fixture(async f=>{
  const h=helpSetup(f);h.send();await turn();
  const current=f.meetings.state().current!,id=current.turns[0].attemptId!;
  f.gateway.finish('Partial lead result','error');
  await f.assignments.reconcile(id);await f.meetings.reconcile();await f.meetings.reconcile();await turn();
  assert.equal(h.view().activity?.state,'stopped');assert.equal(h.view().activity?.answer,undefined);
  assert.equal(f.gateway.nativeCalls.length,1);assert.deepEqual(f.activity.recentTaskHelp().items,[]);
}));

function secondSetup(f:ReturnType<typeof setup>,automatic=false){
  const h=helpSetup(f);
  const create=(name:string)=>f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',
    entityId:'agent:'+randomUUID(),expectedRevision:0,payload:{...blankRecord('agent','UTC'),name,
      access:{tasks:'read'},position:'Quality Partner',instructions:'Never ignore a constraint.'}});
  f.agents.push(create('June'));
  const ids=f.agents.map(a=>a.id);
  const set=(i:number,patch:object={})=>{
    const agentId=ids[i],{sleep,...value}=defaultAgentActivityPreferences();
    f.activity.command(f.device,{requestId:randomUUID(),epoch:f.store.epoch,agentId,
      expectedRevision:f.activity.preference(agentId).revision,type:'preferences',value:{
        ...value,initiative:automatic?'proactive':'on-request',taskHelp:automatic?(i?'support':'lead'):'ask',
        dailyLimit:1,helpMinutes:i===2?3:6,
        secondOpinion:{when:automatic?'complex':'ask',limit:1,skills:i===1?['timing']:i===2?['risk']:[],
          ...(automatic?{automatic:i===1?['timing']:i===2?['risk']:[]}:{})},
        ...patch,
      }});
  };
  ids.forEach((_,i)=>set(i));
  const second={reviewer:ids[2],focus:'timing',check:'risk'};
  const request=()=>({...h.request(),second});
  return {...h,ids,second,request,set};
}

async function returnReview(f:ReturnType<typeof setup>,reply:string) {
  const m=f.meetings.state().current!,id=m.turns[m.next].attemptId!;
  assert(id);
  f.gateway.finish(reply);
  await f.assignments.reconcile(id);await f.meetings.reconcile();await f.meetings.reconcile();await turn();
}

test('a limited second opinion sends four compact prompts, bills each slot once, and exposes current skills',()=>fixture(async f=>{
  const h=secondSetup(f),q=h.request(),res=h.send(q);
  assert.deepEqual(h.send(q),res);
  await turn();
  const m=f.meetings.state().current!;
  assert.deepEqual(m.turns.map(t=>t.agentId),[...h.ids,h.ids[0]]);
  assert.deepEqual(m.review,{focus:'timing',check:'risk'});
  const names=['Aster','Harbor','June'];
  assert.deepEqual(h.view().activity?.second?.slots,names.map(name=>({name,used:1,limit:1})));
  assert.equal(h.view().activity?.deadline,f.now()+3*60000);
  const replies=['Can we finish?','Try a 10 minute test','CHANGE\nAllow for setup.','ASK\nIs the tripod ready?'];
  for(let i=0;i<4;i++){
    const prompt=JSON.stringify(f.gateway.nativeCalls[i]);
    assert.match(prompt,/Set the tripod/);assert.doesNotMatch(prompt,/hidden|nova_read|nova_write|reading notes/);
    if(i===1)assert.match(prompt,/Time Check/);
    if(i===2)assert.match(prompt,/Risk Check/);
    if(i===3)assert.match(prompt,/Allow for setup/);
    const id=f.meetings.state().current!.turns[i].attemptId!;
    assert.equal(f.assignments.canReviewModule(id,'records.list',{kind:'task'},false),false);
    await returnReview(f,replies[i]);
  }
  const result=h.view().activity!;
  assert.equal(result.state,'finished');assert.equal(result.replies,4);
  assert.deepEqual(result.exchange?.map(a=>a.name),names);
  assert.equal(f.store.readEntity('task',h.id)?.revision,1);
  assert.deepEqual(h.send(q),res);
  assert.equal(f.gateway.nativeCalls.length,4);
  h.add({title:'Next version'},1);
  const query={taskId:h.id,taskRevision:2};
  const read=()=>f.activity.taskHelp(query);
  const again=()=>f.activity.requestHelp(f.device,{...q,...query,review:read().review,requestId:randomUUID()});
  assert.deepEqual(read().choices.map(c=>c.team?.remaining),[0,0,0]);
  assert.throws(again,/changed/);
  f.advance(-60000);assert.throws(again,/changed/);
  f.advance(86460000);
  assert.deepEqual(read().choices.map(c=>c.team?.remaining),[1,1,1]);
  assert.equal(f.gateway.nativeCalls.length,4);
}));

test('a second opinion needs a distinct, awake, consenting specialist and two offered skills',()=>fixture(async f=>{
  const h=secondSetup(f),q=h.request();
  for(const patch of [{reviewer:q.lead},{reviewer:q.helper},{reviewer:'unknown'},{focus:'sequence'},{focus:'timing',check:'timing'},
    {check:'contact'},{check:'start'},{extra:true}])assert.throws(()=>h.send({...q,second:{...q.second,...patch}}));
  h.set(2,{secondOpinion:undefined});assert.throws(()=>h.send(q));
  assert.throws(()=>h.send(h.request()));
  h.set(2);f.command(h.ids[2],'sleep');assert.throws(()=>h.send(h.request()));
  f.command(h.ids[2],'wake');h.agent(2,false);assert.throws(()=>h.send(h.request()));
  assert.equal(f.gateway.nativeCalls.length,0);
  assert.equal(f.meetings.state().current,null);
  assert.equal(f.store.internalList('agents:second-opinion:').length,0);
}));

test('revoking the third person after a reply blocks the next turn, retaining the original budget',()=>fixture(async f=>{
  const h=secondSetup(f);h.send(h.request());await turn();
  await returnReview(f,'Can we finish?');
  h.set(2,{secondOpinion:undefined});
  await f.meetings.reconcile();await turn();
  assert.equal(h.view().activity?.state,'stopped');
  assert.equal(f.gateway.nativeCalls.length,2);
  assert.equal(f.store.internalList('agents:second-opinion:').length,3);
  assert(!h.view().activity?.answer);
}));

for(const mode of ['simple','complex','only-on-request','exhausted'] as const)
test('automatic second opinion honors complexity, standing permissions and separate budgets · '+mode,()=>fixture(async f=>{
  const h=secondSetup(f,true);
  h.add({estimateMinutes:mode==='simple'?30:60},1);
  if(mode==='only-on-request')h.set(2,{secondOpinion:{when:'ask',limit:1,skills:['risk']}});
  if(mode==='exhausted'){
    const p=f.activity.preference(h.ids[2]);
    const layout=f.store.readEntity('layout','layout');
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:layout?.value.timezone??'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(f.now()+31*60000));
    f.store.internalWrite('agents:activity:preference:'+h.ids[2],{...p,conversationsToday:1,day});
  }
  f.advance(31*60000);f.activity.tick();await turn();
  const activity=f.activity.taskHelp({taskId:h.id,taskRevision:2}).activity!;
  assert.equal(activity.mode,'proactive');
  assert.equal(activity.second?.reason,mode==='complex'?'duration':undefined);
  const count=mode==='complex'?3:2;
  assert.equal(f.meetings.state().current?.attendees.length,count);
  assert.equal(f.activity.state().preferences.reduce((n,p)=>n+p.conversationsToday,0),count+(mode==='exhausted'?1:0));
  assert.equal(f.store.internalList('agents:second-opinion:').length,count===3?3:0);
  assert.equal(f.gateway.nativeCalls.length,1);
}));

test('ending a review between turns cannot stop an unrelated active assignment',()=>fixture(async f=>{
  const h=secondSetup(f);
  h.send(h.request());await turn();
  const m=f.meetings.state().current!,id=m.turns[0].attemptId!;
  f.gateway.finish('Lead reply');
  await f.assignments.reconcile(id);await f.meetings.reconcile();
  const between=f.meetings.state().current!;
  assert.equal(between.next,1);
  assert(!between.turns[1].attemptId);
  const outsider=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'agent',
    entityId:'agent:'+randomUUID(),expectedRevision:0,payload:{...blankRecord('agent','UTC'),name:'Nico',position:'Editor',instructions:'Read the brief.'}});
  const plan=f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'assignment',entityId:'assignment:'+randomUUID(),expectedRevision:0,
    payload:{...blankRecord('assignment','UTC'),agentId:outsider.id,agentRevision:outsider.revision,title:'Private assignment'}});
  const other=f.assignments.start(f.device,{requestId:randomUUID(),epoch:f.store.epoch,assignmentId:plan.id,revision:plan.revision,projectRevision:null});
  await turn();await f.meetings.reconcile();
  const current=f.meetings.state().current!;
  const stop={requestId:randomUUID(),epoch:f.store.epoch,type:'end',meetingId:m.id,expectedRevision:current.revision};
  f.meetings.command(f.device,stop);await turn();f.meetings.command(f.device,stop);
  assert.equal(f.gateway.calls.filter(c=>c.method==='e3.assignments.stop').length,0);
  assert.equal(f.assignments.summary(other.id).state,'running');
  assert.equal(f.meetings.detail(m.id).turns[1].attemptId,undefined);
  assert.equal(f.meetings.detail(m.id).next,1);
}));

test('a rejected third charge rolls back the entire review including the request receipt',()=>fixture(async f=>{
  const h=secondSetup(f),request=h.request(),write=f.store.internalWrite.bind(f.store);
  let slots=0;
  f.store.internalWrite=((id,value)=>{
    if(id.startsWith('agents:second-opinion:')&&++slots===3)throw new Error('slot write interrupted');
    return write(id,value);
  }) as typeof f.store.internalWrite;
  try{assert.throws(()=>h.send(request),/slot write interrupted/);}finally{f.store.internalWrite=write;}
  assert.equal(f.store.internalList('agents:second-opinion:').length,0);
  assert.equal(f.store.internalList('agents:activity:conversation:').length,0);
  assert(!h.view().activity);assert.equal(f.gateway.nativeCalls.length,0);
  const receipt=h.send(request);assert.deepEqual(h.send(request),receipt);await turn();
  assert.equal(f.store.internalList('agents:second-opinion:').length,3);
  assert.equal(f.gateway.nativeCalls.length,1);
}));

test('third participant loses access while capabilities are pending, no worker is contacted',()=>fixture(async f=>{
  const h=secondSetup(f);let release!:()=>void;
  f.gateway.holdCapabilities=new Promise<void>(r=>{release=r;});
  try{h.send(h.request());await turn();h.agent(2,false);}finally{release();}
  await turn();await f.meetings.reconcile();await turn();
  assert.equal(f.gateway.nativeCalls.length,0);assert.equal(h.view().activity?.state,'stopped');
}));

async function restartReview(f: ReturnType<typeof setup>) {
  const epoch=f.store.epoch;
  f.activity.close();await f.meetings.close();await f.assignments.close();f.gateway.stopJournal?.();f.store.close();
  const store=new Store(f.directory),gateway=new WorkerTransport(f.directory,epoch);
  const assignments=new AssignmentService(store,gateway),activity=new AgentActivity(store,assignments,f.now);
  const meetings=new HubMeetings(store,assignments,Date.now,activity);
  activity.attachMeetings(meetings);
  Object.assign(f,{store,gateway,assignments,activity,meetings});
  assert.equal(store.epoch,epoch);
}

test('a lost admission response survives a database reopen without duplicating the second opinion',()=>fixture(async f=>{
  const h=secondSetup(f),q=h.request(),admit=f.store.admit.bind(f.store);
  f.store.admit=((device,input,intent,prepare)=>{
    const result=admit(device,input,intent,prepare);
    if(input.requestId===q.requestId)throw new Error('lost receipt after commit');
    return result;
  }) as typeof f.store.admit;
  assert.throws(()=>h.send(q),/lost receipt/);
  assert.equal(f.gateway.nativeCalls.length,0);
  assert.equal(h.view().activity?.state,'queued');
  const before=f.store.internalList<number[]>('agents:second-opinion:');
  assert.deepEqual(before.map(list=>list.length),[1,1,1]);
  await restartReview(f);
  f.activity.tick();f.activity.tick();await turn();
  const saved=f.activity.requestHelp(f.device,q);
  assert.equal(f.activity.state().conversations[0].id,saved.id);
  assert.equal(f.gateway.nativeCalls.length,1);
  assert.deepEqual(f.store.internalList('agents:second-opinion:'),before);
  assert.equal(f.activity.taskHelp({taskId:h.id,taskRevision:1}).activity?.second?.reviewerName,'June');
}));

async function finishDecision(f:ReturnType<typeof setup>,check='CHANGE\nReserve a setup window.',final='ASK\nCan you start earlier?'){
  const h=secondSetup(f);
  h.send(h.request());await turn();
  for(const reply of ['What is practical?','Try a short test first.',check,final])await returnReview(f,reply);
  const query={taskId:h.id,taskRevision:1};
  const read=()=>f.activity.taskHelp(query).activity!;
  const request=(choice='helper')=>{
    const d=read().decision!;
    return {...query,requestId:randomUUID(),epoch:f.store.epoch,choice,confirmed:true,expectedRevision:d.revision,
      review:d.review,...(choice==='later'?{laterMinutes:d.laterMinutes}:{})};
  };
  const decide=(cmd:unknown)=>f.activity.chooseAdvice(f.device,cmd);
  return {h,query,read,request,decide};
}

test('disagreement stays actionable beyond the recent list, then keeps one decision in the original discussion',()=>fixture(async f=>{
  const {h,read,request,decide}=await finishDecision(f);
  const initial=f.store.readEntity('task',h.id),meeting=f.meetings.state().history[0];
  assert.equal(read().answer,'Can you start earlier?');
  assert.equal(read().decision?.reason,'question');
  assert.deepEqual(read().decision?.options.map(o=>o.key),['helper','reviewer']);
  assert.throws(()=>decide(request('lead')),/changed/);
  f.store.internalWrite('agents:task-help-index',[]);
  f.advance(25*3600000);
  assert.equal(f.activity.recentTaskHelp().items[0].priority,'urgent');
  const old=request(),choice=request('reviewer');
  const receipt=decide(choice);
  assert.deepEqual(decide(choice),receipt);
  assert.throws(()=>decide(old),/changed/);
  assert.equal(read().decision?.choice,'reviewer');assert.equal(read().decision?.state,'saved');
  assert.equal(f.meetings.detail(meeting.id).adviceChoice?.choice,'reviewer');
  assert.deepEqual(f.activity.recentTaskHelp().items,[]);
  assert.deepEqual(f.store.readEntity('task',h.id),initial);
  assert.equal(f.gateway.nativeCalls.length,4);
  await restartReview(f);
  assert.deepEqual(decide(choice),receipt);assert.equal(read().decision?.choice,'reviewer');
  assert.throws(()=>decide({...choice,choice:'owner'}),/different work/);
  assert.throws(()=>decide(request('later')),/changed/);
  decide(request('owner'));assert.equal(read().decision?.revision,2);
  assert.equal(f.meetings.detail(meeting.id).adviceChoice?.choice,'owner');
  assert.equal(f.gateway.nativeCalls.length,0);
}));

test('a nonconforming reply requires a person and cannot be selected as advice',()=>fixture(async f=>{
  const {read,request,decide}=await finishDecision(f,'Almost agreed.','AGREE\nStart now.');
  assert.equal(read().decision?.reason,'uncertain');
  assert.throws(()=>decide(request('reviewer')),/changed/);
  decide(request('owner'));assert.equal(read().decision?.choice,'owner');
}));

test('a deferred review returns at the owner deadline across restart, even from the previous unindexed format',()=>fixture(async f=>{
  const {read,request,decide}=await finishDecision(f);
  f.store.internalWrite('agents:second-opinion-index',[]);
  f.store.internalWrite('agents:task-help-index',[]);
  const later=request('later');
  assert.equal(later.laterMinutes,10);
  assert.throws(()=>decide({...later,laterMinutes:60}),/changed/);
  const receipt=decide(later);assert.deepEqual(decide(later),receipt);
  assert.equal(read().decision?.until,f.now()+600000);
  assert.equal(read().decision?.state,'later');
  await restartReview(f);f.advance(599999);assert.deepEqual(f.activity.recentTaskHelp().items,[]);
  f.advance(1);assert.equal(f.activity.recentTaskHelp().items.length,1);
  assert.equal(read().decision?.state,'open');
  decide(request('later'));f.advance(-60000);
  assert.equal(read().decision?.state,'open');
  assert.equal(f.activity.recentTaskHelp().items.length,1);
  assert.equal(f.gateway.nativeCalls.length,0);
}));

test('unflagged advice expires normally without waiting for another review',()=>fixture(async f=>{
  const {read}=await finishDecision(f,'AGREE\nEnough time.','AGREE\nTry a short test first.');
  assert.equal(read().decision,undefined);
  assert.equal(f.activity.recentTaskHelp().items.length,1);
  f.advance(86400000);
  assert.deepEqual(f.activity.recentTaskHelp().items,[]);
}));

test('an altered source or terminal reply invalidates a pending decision',()=>fixture(async f=>{
  const {h,request,decide}=await finishDecision(f);
  const first=request('reviewer'),m=f.meetings.state().history[0],id='hub:meeting:'+m.id;
  const actual=f.store.internalRead<typeof m>(id)!;
  const original=structuredClone(actual);
  actual.turns[2].result!.text='CHANGE\nA newer recommendation.';
  f.store.internalWrite(id,actual);
  assert.throws(()=>decide(first),/changed/);
  assert(!h.view().activity?.answer);
  f.store.internalWrite(id,original);
  const second=request();
  h.add({title:'Different plan'},1);
  assert.throws(()=>decide(second),/changed/);
  assert.equal(f.meetings.detail(m.id).adviceChoice,undefined);
  assert.deepEqual(f.activity.recentTaskHelp().items,[]);
  assert.equal(f.gateway.nativeCalls.length,4);
}));

test('failure saving a choice rolls the Hub receipt back with it',()=>fixture(async f=>{
  const {read,request,decide}=await finishDecision(f),cmd=request(),write=f.store.internalWrite.bind(f.store);
  f.store.internalWrite=((id,value)=>{
    if(id.startsWith('agents:task-help:'))throw new Error('choice write failed');
    return write(id,value);
  }) as typeof f.store.internalWrite;
  try{assert.throws(()=>decide(cmd),/choice write failed/);}finally{f.store.internalWrite=write;}
  assert.equal(f.meetings.state().history[0].adviceChoice,undefined);
  assert.equal(read().decision?.state,'open');assert(f.activity.recentTaskHelp().items[0].priority);
  decide(cmd);assert.equal(read().decision?.state,'saved');
}));

test('a response cannot migrate across discussions and a changed reply cannot inherit a saved choice',()=>fixture(async f=>{
  const {read,request,decide}=await finishDecision(f);
  const current=f.meetings.state().history[0];
  const key='hub:meeting:'+current.id;
  const raw=f.store.internalRead<typeof current & {autonomy:{id:string}}>(key)!;
  const occurrenceKey='agents:activity:conversation:'+raw.autonomy.id;
  const source=f.store.internalRead<object>(occurrenceKey)!;
  const id=randomUUID(),other=structuredClone(raw);
  other.id=id;other.autonomy.id=randomUUID();
  f.store.internalWrite('hub:meeting:'+id,other);
  const choice=request('helper');
  f.store.internalWrite(occurrenceKey,{...source,meetingId:id});
  assert(!read().answer);assert(!read().decision);assert.throws(()=>decide(choice),/changed/);
  f.store.internalWrite(occurrenceKey,source);decide(choice);
  const edited=f.store.internalRead<typeof current>(key)!;
  edited.turns[1].result!.text='Replaced after your choice';
  f.store.internalWrite(key,edited);
  assert(!read().answer);assert(!f.meetings.detail(current.id).adviceChoice);
  assert(!f.meetings.detail(current.id).turns[1].result);
}));

test('one urgent choice outranks a newer routine question, and deferring advances the queue',()=>fixture(async f=>{
  const {h,request,decide}=await finishDecision(f);
  f.advance(1000);
  for(const i of [0,1,2])h.set(i,{secondOpinion:{when:'ask',limit:2,skills:i===1?['timing']:['risk']}});
  const taskId='task:'+randomUUID();
  f.store.mutate(f.device,{requestId:randomUUID(),epoch:f.store.epoch,kind:'task',entityId:taskId,expectedRevision:0,
    payload:{title:'Consider a later project',planned:'',due:'',notes:'',priority:'low',status:'active'}});
  const query={taskId,taskRevision:1};
  f.activity.requestHelp(f.device,{...h.request(),...query,review:f.activity.taskHelp(query).review});
  await turn();
  for(const reply of ['Which step?','Outline the plan.','CHANGE\nCheck the date.','ASK\nStart with the outline?'])
    await returnReview(f,reply);
  const order=()=>f.activity.recentTaskHelp().items.filter(i=>i.priority).map(i=>i.taskId);
  assert.deepEqual(order(),[h.id,taskId]);
  decide(request('later'));
  assert.deepEqual(order(),[taskId]);
  f.advance(600000);assert.deepEqual(order(),[h.id,taskId]);
  assert.equal(f.gateway.nativeCalls.length,8);
}));

test('an old preference save can preserve or narrow a standing rule, never create or widen one',()=>fixture(async f=>{
  const h=secondSetup(f,true),agentId=h.ids[1],key='agents:activity:preference:'+agentId;
  const old=f.activity.preference(agentId);
  const legacy={when:'complex' as const,skills:['timing' as const],limit:1};
  const use=(value:object)=>h.set(1,{secondOpinion:value});
  assert.throws(()=>use(legacy),/automatically/);
  f.store.internalWrite(key,{...old,value:{...old.value,secondOpinion:legacy}});
  use(legacy);assert.equal(f.activity.preference(agentId).value.secondOpinion?.automatic,undefined);
  assert.throws(()=>use({...legacy,skills:['timing','risk']}),/automatically/);
  assert.throws(()=>use({...legacy,limit:4}),/automatically/);
  assert.throws(()=>h.set(1,{dailyLimit:5,secondOpinion:legacy}),/automatically/);
  assert.throws(()=>h.set(1,{helpMinutes:9,secondOpinion:legacy}),/automatically/);
  assert.throws(()=>h.set(1,{taskHelp:'either',secondOpinion:legacy}),/automatically/);
  use({...legacy,when:'ask'});assert.throws(()=>use(legacy),/automatically/);
  h.set(1,{secondOpinion:undefined});assert.throws(()=>use(legacy),/automatically/);
  use({...legacy,automatic:[]});assert.throws(()=>use(legacy),/automatically/);
  assert.equal(f.gateway.nativeCalls.length,0);
}));

test('an ask-only specialist skill stays out of automatic work and spends no second-opinion slot',()=>fixture(async f=>{
  const h=secondSetup(f,true);
  h.set(2,{secondOpinion:{when:'complex',skills:['risk'],automatic:[],limit:1}});
  h.add({estimateMinutes:70},1);f.advance(31*60000);f.activity.tick();await turn();
  const m=f.meetings.state().current!;
  assert.equal(m.attendees.length,2);
  assert(!m.review);
  assert(f.activity.state().preferences.every(p=>p.reviewSlots?.remaining===1));
  assert.equal(f.gateway.nativeCalls.length,1);
}));

test('an explicit review can use an ask-only skill and shows when capacity returns',()=>fixture(async f=>{
  const h=secondSetup(f,true);
  h.set(2,{secondOpinion:{when:'complex',skills:['risk'],automatic:[],limit:1}});
  h.send(h.request());await turn();
  assert.equal(f.meetings.state().current?.attendees.length,3);
  for(const p of f.activity.state().preferences)assert.deepEqual(p.reviewSlots,{remaining:0,next:f.now()+86400000});
  f.advance(86400000);assert(f.activity.state().preferences.every(p=>p.reviewSlots?.remaining===1 && !p.reviewSlots.next));
}));
