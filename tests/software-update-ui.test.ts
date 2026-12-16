import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Parser } from 'htmlparser2';
import type { UpdateStatus } from '../packages/domain/software-update.js';
import { confirmedUpdateReceipt, retainedUpdateRequest, sameDisplayedUpdate, SoftwareUpdateView } from '../apps/client/src/SoftwareUpdateSettings.js';

const status = (patch: Partial<UpdateStatus> = {}): UpdateStatus => ({
  installed: { novaVersion: '1.12.11', candidateId: 'old', agent: { id: 'openclaw', name: 'OpenClaw', state: 'ready', version: '2026.9.2' } },
  availability: 'available', checkedAt: 1000, installation: { supported: true },
  release: { candidateId: 'new', novaVersion: '1.13.0', agentVersion: '2026.9.2', notes: ['A reviewed change'], downloadBytes: 1024 },
  ...patch,
});
const job = (state: NonNullable<UpdateStatus['job']>['state']): NonNullable<UpdateStatus['job']> => ({ id: 'job', candidateId: 'new', state, requestedAt: 1000, updatedAt: 2000 });
const noAction = () => assert.fail('Rendering cannot send an update command');
function render(value = status(), props: Partial<Parameters<typeof SoftwareUpdateView>[0]> = {}) {
  return renderToStaticMarkup(createElement(SoftwareUpdateView, { status: value, online: true, failed: false, pending: false, check: noAction, install: noAction, cancel: noAction, retry: noAction, ...props }));
}
function elements(html: string, tag: string) {
  const found: { attributes: Record<string, string>; text: string }[] = [];
  let current: typeof found[number] | undefined;
  new Parser({ onopentag(name, attributes) { if (name === tag) { current = { attributes, text: '' }; found.push(current); } }, ontext(text) { if (current) current.text += text; }, onclosetag(name) { if (name === tag) current = undefined; } }).end(html);
  return found;
}

test('only the fresh available reviewed pair enables installation', () => {
  assert.equal(elements(render(), 'button').find(b => b.text === 'Update Nova Dream')?.attributes.disabled, undefined);
  for (const props of [{ online: false }, { failed: true }, { restricted: 'Use the owner session.' }, { busy: 'check' as const }]) {
    assert.ok('disabled' in elements(render(status(), props), 'button').find(b => b.text === 'Update Nova Dream')!.attributes);
  }
  assert.ok('disabled' in elements(render(status({ installation: { supported: false, reason: 'Host setup required.' } })), 'button').find(b => b.text === 'Update Nova Dream')!.attributes);
  for (const availability of ['checking', 'current', 'unavailable', 'error'] as const) assert.equal(elements(render(status({ availability })), 'button').some(b => /Update Nova Dream|Update Nova Dream when idle/.test(b.text)), false);
  assert.ok(elements(render(status(), { restricted: 'Read-only paired device.' }), 'button').every(b => 'disabled' in b.attributes));
});

test('failed refresh cannot claim current status or a connected agent version', () => {
  for (const props of [{ failed: true }, { online: false }]) {
    const html = render(status({ availability: 'current', release: undefined }), props);
    assert.doesNotMatch(html, /Up to date|2026\.9\.2/);
    assert.match(html, /Last known: Nova 1\.5 \(1\.12\.11\)/);
  }
  assert.doesNotMatch(render(status({ installed: { ...status().installed, agent: { id: 'openclaw', name: 'OpenClaw', state: 'disconnected', version: 'old-reported-version' } } })), /old-reported-version/);
});

test('the loaded interface and independently installed backend keep truthful versions', () => {
  const html = render(status({ availability: 'current', release: undefined }), { interfaceIdentity: { version: '2.3.0', build: '1.0.287', frontendId: 'a'.repeat(64) } });
  const versions = elements(html, 'div').filter(element => /Nova Dream (interface|service)/.test(element.text));
  assert.ok(versions.some(element => element.text.includes('Nova Dream interfaceNova 2.1 (2.3.0)')));
  assert.ok(versions.some(element => element.text.includes('Nova Dream serviceNova 1.5 (1.12.11)')));
  assert.match(html, /Up to date/);
  assert.equal(elements(html, 'button').some(button => /Reload|Refresh|Update Nova Dream/.test(button.text)), false);
});

test('release names follow their own interface and offer, leaving the installed service identity intact', () => {
  const destination = { ...status().release!, novaVersion: '2.31.0' };
  const html = render(status({ release: destination }), { interfaceIdentity: { version: '2.30.2', build: '1.0.427' } });
  assert.ok(html.includes('Nova 2.9 Connect (2.30.2)'));
  assert.ok(html.includes('Nova 3 Focus (2.31.0)'));
  assert.ok(html.includes('1.12.11'));
  assert.ok(elements(html, 'button').some(button => button.text === 'Update Nova Dream'));
});

test('work blockers offer an idle update and active jobs prevent another installation', () => {
  const waiting = render(status({ blocker: { code: 'active_work', message: 'Assistant work is active.' } }));
  assert.ok(elements(waiting, 'button').find(b => b.text === 'Update Nova Dream when idle' && !('disabled' in b.attributes)));
  assert.match(waiting, /Assistant work is active/);
  for (const state of ['waiting', 'downloading', 'verifying', 'preparing', 'installing', 'restarting', 'checking'] as const) {
    const buttons = elements(render(status({ job: job(state) })), 'button');
    assert.equal(buttons.some(b => /Update Nova Dream|Update Nova Dream when idle/.test(b.text)), false);
    assert.equal(buttons.some(b => b.text === 'Cancel update'), ['waiting', 'downloading', 'verifying'].includes(state));
  }
});

test('progress represents observed download bytes only', () => {
  const downloading = { ...job('downloading'), download: { received: 512, total: 1024 } };
  const bar = elements(render(status({ job: downloading })), 'progress')[0];
  assert.equal(bar.attributes.value, '512'); assert.equal(bar.attributes.max, '1024');
  for (const state of ['verifying', 'preparing', 'restarting', 'checking', 'completed', 'restored', 'failed'] as const) assert.equal(elements(render(status({ job: { ...downloading, state } })), 'progress').length, 0);
  for (const total of [0, NaN, Infinity]) assert.equal(elements(render(status({ job: { ...downloading, download: { received: 0, total } } })), 'progress').length, 0);
  assert.match(render(status({ job: job('checking') })), /Checking readiness/);
  assert.doesNotMatch(render(status({ job: job('checking') })), />Updated</);
  assert.match(render(status({ job: job('restored') })), /Previous version restored/);
});

test('uncertain receipts retain the original candidate and cannot offer a second update', () => {
  const saved = { epoch: 'bc24a65c-bbf6-428a-839c-ce188b0e96ca', candidateId: 'b'.repeat(64), idempotencyKey: 'bce1b67e-475b-4118-a95c-65f9d1ffc71c', when: 'idle' as const };
  assert.deepEqual(retainedUpdateRequest({ ...saved, unexpected: 'omit' }, saved.epoch), saved);
  assert.equal(retainedUpdateRequest(saved, 'other-workspace'), undefined);
  for (const invalid of [null, { ...saved, when: 'automatic' }, { ...saved, idempotencyKey: 1 }, {...saved,candidateId:'alias'}, {...saved,idempotencyKey:'invalid'}]) assert.equal(retainedUpdateRequest(invalid, saved.epoch), undefined);
  const buttons = elements(render(status(), { pending: true }), 'button');
  assert.equal(buttons.some(b => /Update Nova Dream|Update Nova Dream when idle/.test(b.text)), false);
  assert.ok(buttons.find(b => b.text === 'Check saved request'));
  assert.equal(confirmedUpdateReceipt(saved,status({job:job('completed')})),undefined);
  assert.equal(confirmedUpdateReceipt(saved,status({job:{...job('cancelled'),id:'b1908e6c-9138-408e-a062-40d8ba85db92',candidateId:saved.candidateId}}))?.state,'cancelled');
  assert.match(render(status(),{receipt:'Saved update request: Update cancelled.'}),/Saved update request: Update cancelled\./);
});


test('a combined reviewed release has one action, while upstream discovery alone cannot authorize installation', () => {
  const both=status({release:{...status().release!,agentVersion:'2026.9.6'}});
  assert.equal(elements(render(both),'button').filter(b=>b.text==='Update all').length,1);
  const engine=status({release:{...both.release!,novaVersion:status().installed.novaVersion}});
  assert.equal(elements(render(engine),'button').filter(b=>b.text==='Update OpenClaw').length,1);
  const upstream=status({availability:'available',release:undefined,agentUpdate:{state:'available',version:'2026.9.6',releaseNotesUrl:'https://github.com/openclaw/openclaw/releases/tag/v2026.9.6'}});
  const html=render(upstream);assert.match(html,/OpenClaw update available/);assert.doesNotMatch(html,/Up to date/);
  assert.equal(elements(html,'button').filter(b=>/^Update /.test(b.text)).length,0);
  assert.match(html,/compatible installation package is not yet available/);
});

test('stale cancellation and changed job identity are rejected before posting', () => {
  const original = {...job('waiting'),releaseId:'a'.repeat(64)};
  assert(sameDisplayedUpdate(original,{...original,state:'verifying'}));
  for (const changed of [undefined,{...original,id:'replacement'},{...original,releaseId:undefined},
    {...original,candidateId:'another'},{...original,state:'installing' as const}]) {
    assert(!sameDisplayedUpdate(original,changed));
  }
});

test('a candidate match alone cannot confirm a different release, unknown job state or missing receipt ID', () => {
  const intent={epoch:'bc24a65c-bbf6-428a-839c-ce188b0e96ca',candidateId:'b'.repeat(64),idempotencyKey:'bce1b67e-475b-4118-a95c-65f9d1ffc71c',when:'idle' as const};
  const prior={...job('waiting'),candidateId:intent.candidateId,id:'b1908e6c-9138-408e-a062-40d8ba85db92'};
  assert(confirmedUpdateReceipt(intent,status({job:prior})));
  for(const change of [{releaseId:'e'.repeat(64)}, {id:''}, {state:'wrong'}]) {
    assert.equal(confirmedUpdateReceipt(intent,status({job:{...prior,...change} as typeof prior})),undefined);
  }
  assert.equal(confirmedUpdateReceipt({...intent,releaseId:'e'.repeat(64)},status({job:prior})),undefined);
});

test('upstream links must match the precise regular tag and a disconnected supervisor cannot display live success', () => {
  const upstream = {state:'available' as const,version:'2026.9.6-1',releaseNotesUrl:'https://github.com/openclaw/openclaw/releases/tag/v2026.9.6-1'};
  assert.equal(elements(render(status({agentUpdate:upstream})),'a').length,1);
  assert.equal(elements(render(status({agentUpdate:{...upstream,releaseNotesUrl:'https://example.test/'}})),'a').length,0);
  const disconnected = render(status({job:job('completed'),disconnected:true,agentUpdate:upstream}));
  assert.doesNotMatch(disconnected,/>Updated<|OpenClaw release notes/);
  assert.match(disconnected,/Reconnecting to update status/);
  assert(elements(disconnected,'button').filter(b=>b.text.includes('Update Nova')).every(b=>'disabled' in b.attributes));
});

test('the owner report separates pending work and access from a signed offer without enabling installation', () => {
  const readiness: NonNullable<UpdateStatus['readiness']> = {
    activity: {observedAt:500, groups:['voice','agents','recovery']},
    connection:{protocol:'reported',runtime:'reported',model:'reported',voice:'access',team:'access',direct:'version',
      scheduleRead:'reported',scheduleHistory:'methods',scheduleRevision:'version'},
  };
  const input=status({readiness,blocker:{code:'voice',message:'Finish the call.'},installation:{supported:false,reason:'Review required.'}});
  const html=render(input);
  assert.match(html,/Finish the call/);assert.match(html,/agent work and backup or recovery/);assert.doesNotMatch(html,/voice or dictation/i);
  assert.match(html,/4 of 9 reported/);assert.match(html,/Access missing/);assert.match(html,/Outside supported versions/);
  assert(elements(html,'button').filter(b=>b.text.startsWith('Update ')).every(b=>'disabled' in b.attributes));
  for (const props of [{failed:true},{online:false},{restricted:'Owner only.'},{pending:true}]) {
    assert.doesNotMatch(render(input,props),/Connection Checks|Access missing|Outside supported versions/);
  }
});
