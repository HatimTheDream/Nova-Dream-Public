import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { SoftwareUpdates, type UpdateWorkspace } from '../apps/service/software-updates.js';
import type { AssistantConnection } from '../packages/domain/assistant.js';
import { activityGroups, connectionSignals, connectorProfile as profile } from '../packages/domain/update-readiness.js';

const agent = {id:'openclaw',name:'OpenClaw',version:'2026.9.8',state:'ready' as const};
function connection(): AssistantConnection {
  return {state:'ready', message:'private', url:'wss://private.example.test', generation:'private-generation',
    methods:[...new Set([...profile.voice, ...profile.directMethods, ...profile.team, ...profile.scheduleRead, 'cron.get', 'cron.runs'])],
    protocol:4, grantedScopes:['operator.read','operator.write'], modelAuthReady:true};
}

test('protocol and version checks are independent of the permissions advertised by a ready connection', () => {
  const source = connection();
  assert(Object.values(connectionSignals(agent,source)).every(v => v === 'reported'));
  for (const patch of [{state:'connecting' as const},{generation:undefined},{protocol:undefined}]) {
    assert(Object.values(connectionSignals(agent,{...source,...patch})).every(v=>v==='unknown'));
  }
  for (const patch of [{state:'disconnected' as const},{id:'another'},{version:undefined}]) {
    assert(Object.values(connectionSignals({...agent,...patch},source)).every(v=>v==='unknown'));
  }
  const protocol = connectionSignals(agent,{...source,protocol:5});
  assert.equal(protocol.protocol,'version');assert.equal(protocol.direct,'unknown');
  const read = connectionSignals(agent,{...source,grantedScopes:['operator.read'],modelAuthReady:false});
  assert.equal(read.model,'unknown');assert.equal(read.team,'access');assert.equal(read.voice,'access');
  assert.equal(read.direct,'access');assert.equal(read.scheduleRead,'reported');
  const partial = connectionSignals(agent,{...source,methods:source.methods.filter(m=>!['cron.runs','cron.get','talk.client.close','e3.direct.policy'].includes(m))});
  assert.equal(partial.voice,'methods');assert.equal(partial.direct,'methods');assert.equal(partial.scheduleRead,'reported');
  assert.equal(partial.scheduleRevision,'methods');assert.equal(partial.scheduleHistory,'methods');
});

test('discovered corrections do not inherit native or SDK support from a similarly named version', () => {
  for (const [version, runtime, direct, scheduleRevision] of [
    ['2026.8.1','version','version','reported'],['2026.9.2','reported','version','version'],
    ['2026.9.6','reported','version','version'],['2026.9.8','reported','reported','reported'],
    ['2026.9.8-1','version','version','version'],['2026.9.33','version','version','version'],
  ]) {
    const report = connectionSignals({...agent,version},connection());
    assert.deepEqual([report.runtime,report.direct,report.scheduleRevision],[runtime,direct,scheduleRevision]);
  }
});

test('advisory connector profile stays aligned with independent managed runtime and plugin guards', () => {
  const code = (file:string) => readFileSync(new URL('../apps/service/'+file+'.ts', import.meta.url),'utf8');
  const versions = (text?:string) => Array.from((text ?? '').matchAll(/'(\d{4}\.\d+\.\d+(?:-\d+)?)'/g), m=>m[1]);
  assert.deepEqual(versions(code('runtime').split('\n').find(l=>l.includes('includes(pkg.version)'))),profile.managed);
  assert.deepEqual(versions(code('update-native-idle').split('\n').find(l=>l.startsWith('const identity='))),profile.managed);
  assert.deepEqual(versions(code('direct-agent-plugin/index').split('\n').find(l=>l.includes('api.runtime.version !=='))),profile.direct);
  assert.deepEqual(versions(code('host-schedules').split('\n').find(l=>l.startsWith('const testedRevisions='))),profile.scheduleRevision);
  assert(code('gateway').includes(`minProtocol: ${profile.protocol}, maxProtocol: ${profile.protocol}`));
  for (const [name,methods] of [['voice-calls',profile.voice],['assignments',profile.team],['direct-agent-owner',profile.directMethods],['host-schedules',profile.scheduleRead]] as const) {
    const source = code(name);
    for (const method of methods) assert(source.includes(`'${method}'`), method);
  }
});

test('only a fresh acknowledged owner observation supplies work groups and no new workspace inventory runs on status reads', async () => {
  let now = 5000, epoch = randomUUID(), candidateId = 'a'.repeat(64), scans=0, connections=0, offline=false;
  const workspace:UpdateWorkspace = {
    installed:()=>({agent,candidateId,novaVersion:'2.36.3'}), epoch:()=>epoch, heldFor:()=>null,hold:()=>{},
    connection:()=>{connections++;return connection();},
    blockers:()=>{scans++;return ['voice','dictation','meetings','teams','backups','agent-routines','private-code'].map(code=>({code,message:'private-message'}));},
  };
  const updates = new SoftwareUpdates(workspace, {call:async<T>()=>{
    if (offline) throw new Error('offline');
    return {installation:{supported:true},availability:'current',holdFor:null,receiptLookup:true} as T;
  }},()=>now);
  try {
    const report=()=>updates.status(false,true).readiness!;
    assert.equal(report().activity,undefined);
    await updates.refresh();assert.equal(scans,1);
    assert.equal(updates.status().readiness,undefined);
    const restricted=updates.status(true,true);
    assert.equal(restricted.readiness,undefined);assert.equal(restricted.receiptLookup,undefined);
    assert.equal(connections,1);
    assert.deepEqual(report().activity,{observedAt:5000,groups:['voice','agents','recovery','schedules','unknown']});
    assert.doesNotMatch(JSON.stringify(report()),/private|operator\.|cron\./);
    now=4000;assert.equal(report().activity,undefined);
    now=40001;assert.equal(report().activity,undefined);
    assert.equal(scans,1);await updates.refresh();assert(report().activity);
    epoch=randomUUID();assert.equal(report().activity,undefined);
    await updates.refresh(); candidateId='b'.repeat(64);assert.equal(report().activity,undefined);
    await updates.refresh();offline=true;await updates.refresh();assert.equal(report().activity,undefined);
  } finally { updates.close(); }
  assert.deepEqual(activityGroups(['sign-in','mail-delivery','calendar-write','requests','unverified']),['connections','messages','changes','unknown']);
});

test('a delayed observation cannot make a disconnected or busy workspace look quiet', async () => {
  let now=100, release!:()=>void;
  const epoch=randomUUID();
  const updates=new SoftwareUpdates({installed:()=>({agent,candidateId:'a'.repeat(64),novaVersion:'2.36.3'}),
    epoch:()=>epoch, heldFor:()=>null,hold:()=>{},blockers:()=>[]}, {call:async<T>()=>{
      await new Promise<void>(ok=>{release=ok;});
      return {installation:{supported:true},availability:'current',holdFor:null} as T;
    }},()=>now);
  try {
    const pending=updates.refresh();now+=36000;release();await pending;
    assert.equal(updates.status(false,true).readiness?.activity,undefined);
  } finally {updates.close();}
});
