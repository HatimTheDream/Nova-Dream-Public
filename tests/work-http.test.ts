import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {startServer} from '../apps/service/http.js';
import { HostBrowser } from '../apps/service/host-browser.js';

test('host work routes require the workspace session, origin and current epoch without importing ambient GitHub credentials',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'nova-work-http-')),server=await startServer({directory,port:0});
  t.after(async()=>{await server.close();rmSync(directory,{recursive:true,force:true});});
  const session=await fetch(server.origin+'/api/session',{method:'POST',headers:{'X-Edition3-Client':'1','Content-Type':'application/json'},body:'{}'}),cookie=session.headers.get('set-cookie')!.split(';')[0];
  for(const path of ['work/github','work/state','work/team','work/browser'])assert.equal((await fetch(server.origin+'/api/'+path)).status,401);
  const get=async(path:string)=>(await fetch(server.origin+'/api/'+path,{headers:{cookie}})).json();
  assert.equal((await get('work/github')).account,null);assert.deepEqual((await get('work/state')).checkouts,[]);assert.equal((await get('work/browser')).enabled,false);
  const post=(path:string,body:unknown,origin=server.origin)=>fetch(server.origin+'/api/'+path,{method:'POST',headers:{cookie,Origin:origin,'X-Edition3-Client':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  const command={requestId:randomUUID(),epoch:server.store.epoch,action:'disconnect'};
  assert.equal((await post('work/github',command,'https://foreign.example')).status,403);
  assert.equal((await post('work/github',{...command,epoch:randomUUID()})).status,409);
  assert.equal((await post('work/github',command)).status,200);
  const team={requestId:randomUUID(),epoch:server.store.epoch,projectId:'missing',title:'Work',brief:'Check',steps:[{agentId:'a',role:'research'},{agentId:'b',role:'build'}]};
  assert.equal((await post('work/team/start',team)).status,409);assert.deepEqual((await get('work/team')).runs,[]);
});

test('browser result only reads an exact original receipt and never returns private input', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nova-browser-http-'));
  const server = await startServer({ directory, port: 0 });
  t.after(async () => { await server.close(); rmSync(directory, { recursive: true, force: true }); });
  const headers = { 'X-Edition3-Client': '1', 'Content-Type': 'application/json' };
  const session = await fetch(server.origin + '/api/session', { method: 'POST', headers, body: '{}' });
  const cookie = session.headers.get('set-cookie')!.split(';')[0], { deviceId } = await session.json();
  const cmd = { requestId: randomUUID(), epoch: server.store.epoch, input: { action: 'open', url: 'https://example.org/private' } };
  const post = (body: unknown, path = 'result', origin = server.origin, sessionCookie = cookie) =>
    fetch(server.origin + '/api/work/browser/' + path, {
      method: 'POST', headers: { ...headers, cookie: sessionCookie, Origin: origin }, body: JSON.stringify(body),
    });
  assert.equal((await post(cmd, 'result', server.origin, '')).status, 401);
  assert.equal((await post(cmd, 'result', 'https://foreign.example')).status, 403);
  assert.equal((await post({ ...cmd, epoch: randomUUID() })).status, 409);
  assert.equal((await post({ ...cmd, extra: true })).status, 400);
  const unknown = await post(cmd);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 'browser_receipt_unavailable');
  const intent = { type: 'browser.action', ...cmd };
  assert.equal(server.store.replayAdmission(deviceId, cmd, intent), undefined);
  assert.equal(server.store.internalRead('browser:action:' + cmd.requestId), undefined);
  const first = await post(cmd, 'action');
  assert.equal(first.status, 409);
  assert.equal((await first.json()).code, 'browser_disabled');
  assert.deepEqual(server.store.replayAdmission(deviceId, cmd, intent), { accepted: true });
  assert.equal((await post(cmd)).status, 404);
  // A legacy client can repeat POST /action to check a lost response. Granting
  // access later must not turn an admitted, rejected action into fresh work.
  const dispatch = t.mock.method(HostBrowser.prototype, 'act', async () => {
    throw Error('Unexpected browser dispatch');
  });
  server.store.internalWrite('browser:setting', { epoch: cmd.epoch, requestId: randomUUID(), enabled: true });
  const repeated = await post(cmd, 'action');
  assert.equal(repeated.status, 404);
  assert.equal((await repeated.json()).code, 'browser_receipt_unavailable');
  assert.equal(server.store.internalRead('browser:action:' + cmd.requestId), undefined);
  const result = { id: cmd.requestId, state: 'completed', at: 1234, targetId: 'tab1', message: 'Confirmed' };
  const saved = { ...result, input: cmd.input, privateNote: 'must stay private' };
  server.store.internalWrite('browser:action:' + cmd.requestId, saved);
  assert.equal((await post({ ...cmd, input: { ...cmd.input, url: 'https://other.example/' } })).status, 409);
  for (const path of ['result', 'action']) {
    const res = await post(cmd, path);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), result);
  }
  assert.deepEqual(server.store.internalRead('browser:action:' + cmd.requestId), saved);
  assert.equal(dispatch.mock.callCount(), 0);
});
