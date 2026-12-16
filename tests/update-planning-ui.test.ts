import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Parser } from 'htmlparser2';
import { connectionSignals } from '../packages/domain/update-readiness.js';
import type { SoftwareUpdateStatus } from '../packages/domain/software-update.js';
import { SoftwareUpdateView } from '../apps/client/src/SoftwareUpdateSettings.js';
import { previewTiming, timingExample, TimingResult } from '../apps/client/src/UpdatePlanning.js';

function offer(now = Date.now()):SoftwareUpdateStatus {
  const agent = {id:'openclaw',name:'OpenClaw',version:'2026.9.6',state:'ready' as const};
  return {
    installed:{candidateId:'a'.repeat(64),novaVersion:'1.0.1',agent},
    availability:'available',checkedAt:now,installation:{supported:true},
    release:{candidateId:'b'.repeat(64),releaseId:'c'.repeat(64),novaVersion:'1.0.2',agentVersion:'2026.9.8',
      notes:['A change'],downloadBytes:1024},
    readiness:{connection:connectionSignals(agent),activity:{observedAt:now,groups:[]}},
  };
}
const noAction = () => assert.fail('A preview cannot request a host operation');
function render(status:SoftwareUpdateStatus,props:Partial<Parameters<typeof SoftwareUpdateView>[0]> = {}) {
  return renderToStaticMarkup(createElement(SoftwareUpdateView,{
    status,online:true,failed:false,pending:false,check:noAction,install:noAction,cancel:noAction,retry:noAction,...props,
  }));
}
function timing(html:string) {
  return html.match(/<details class="update-signals update-timing"[\s\S]*?<\/details>/)?.[0] ?? '';
}

test('an owner can explore timing separately from the existing install action and connection checks', () => {
  const html = render(offer());
  const panel = timing(html);
  assert.match(panel,/Update Timing/);
  assert.match(panel,/1\.0\.1 to 1\.0\.2/);
  assert.match(panel,/2026\.9\.6 to 2026\.9\.8/);
  assert.match(panel,/Work checked at .*Recheck by/);
  assert.match(panel,/What-If Estimate/);
  assert.match(panel,/Nothing is saved, moved or installed/);
  assert.match(panel,/Use Example/);
  assert.doesNotMatch(panel,/a{64}|b{64}|c{64}|<form|href=|Update all|Check for updates|\d+ min needed/);
  assert.equal(html.match(/>Update all</g)?.length,1);
  assert.match(html,/Connection Checks/);
  let label = false, numbers = 0, menus = 0;
  new Parser({
    onopentag(name,attrs) {
      if (name === 'label') label = true;
      if (name === 'button') assert.equal(attrs.type,'button');
      if (name === 'input' || name === 'select') {
        assert.equal(label,true);
        assert.equal(attrs.autocomplete,'off');
        if (name === 'select') { menus++; return; }
        assert.equal(attrs.type,'number');
        assert.equal(attrs.value,'');
        assert.equal(attrs.min,'1');
        assert.equal(attrs.max,'1440');
        assert.equal(attrs.inputmode,'numeric');
        assert.ok(panel.includes('id="' + attrs['aria-describedby'] + '"'));
        numbers++;
      }
    },
    onclosetag(name) { if (name === 'label') label = false; },
  }).end(panel);
  assert.equal(numbers,6);
  assert.equal(menus,1);
});

test('stale, restricted, offline, running and unconfirmed contexts cannot offer the exercise', () => {
  const status = offer();
  for (const props of [{restricted:'Owner only'},{online:false},{failed:true},{pending:true},{busy:'install' as const}]) {
    assert.equal(timing(render(status,props)),'');
  }
  for (const value of [{...status,disconnected:true as const},{...status,readiness:undefined},
    {...status,release:undefined},{...status,job:{state:'checking' as const,id:'job',candidateId:'b'.repeat(64),
      requestedAt:Date.now(),updatedAt:Date.now()}}]) assert.equal(timing(render(value)),'');
  const stale = timing(render(offer(Date.now() - 36_000)));
  assert.match(stale,/Reopen Software Update/);
  assert.doesNotMatch(stale,/Use Example|<input/);
  const unsupported = timing(render({...status,installation:{supported:false}}));
  assert.match(unsupported,/Managed updates are unavailable/);
  assert.doesNotMatch(unsupported,/Use Example|<input/);
});

test('distinguish installed, bundled and upstream contracts, including correction releases',()=>{
  const status=offer();
  status.agentUpdate={state:'available',version:'2026.9.8-1'};
  const html=render(status);
  const table=html.match(/<table>.*?<\/table>/)?.[0] ?? '';
  assert.match(table,/OpenClaw Versions/);
  assert.match(table,/Installed.*2026\.9\.6.*Included.*2026\.9\.8.*Upstream.*2026\.9\.8-1/);
  const rows=table.split('<tbody>')[1].split('</tr>').slice(0,3);
  assert.deepEqual(rows.map(row=>row.match(/aria-label="Listed"/g)?.length ?? 0),[1,3,0]);
  assert.doesNotMatch(table,/<button|href=|candidateId|releaseId/);
  for (const state of [{pending:true},{online:false},{restricted:'Owner only'}]) {
    assert.doesNotMatch(render(status,state),/OpenClaw Versions/);
  }
  status.release!.candidateId=status.installed.candidateId;
  status.release!.novaVersion=status.installed.novaVersion;
  assert.match(timing(render(status)),/Use Example/);
});

test('the work explanation preserves the reviewed idle action and keeps stale estimates out of view', () => {
  const status = offer();
  status.blocker = {code:'voice',message:'Finish the call.'};
  const html = render(status);
  assert.match(html,/Update all when idle/);
  assert.match(timing(html),/Work pending/);
  assert.match(timing(html),/Recovery time must fit/);
  assert.doesNotMatch(timing(html),/Use Example|<input/);
  const now = Date.now();
  for (const value of [status,offer(now - 35_000),{...offer(now),disconnected:true as const}]) {
    const {estimate} = previewTiming(value,now,timingExample);
    assert.equal(estimate.start,undefined);
    assert.equal(renderToStaticMarkup(createElement(TimingResult,{estimate,now})),'');
  }
});

test('the example protects the occupied block and shows distinct update, recovery and margin costs', () => {
  const now = Date.UTC(2026,0,1,23,50);
  const status = offer(now), before = structuredClone(status);
  const {estimate} = previewTiming(status,now,timingExample);
  assert.equal(estimate.authority,'none');
  assert.equal(estimate.start,now + 16 * 60_000);
  assert.equal(estimate.end,now + 31 * 60_000);
  const result = renderToStaticMarkup(createElement(TimingResult,{estimate,now}));
  assert.match(result,/15 min needed · First gap in 16 min/);
  assert.match(result,/7 min update and checks · 6 min recovery · 2 min extra/);
  const free = previewTiming(status,now,{...timingExample,schedule:'free'});
  assert.equal(free.estimate.start,now);
  const immediate = previewTiming(status,now,{...timingExample,start:'0'});
  assert.equal(immediate.estimate.start,now + 8 * 60_000);
  const short = previewTiming(status,now,{...timingExample,horizon:'30'});
  assert.equal(short.estimate.start,undefined);
  assert.match(renderToStaticMarkup(createElement(TimingResult,{estimate:short.estimate,now})),/No gap fits/);
  assert.deepEqual(status,before);
});

test('blank values, ambiguous calendars and invalid minutes never imply a quiet or shorter window', () => {
  const now = Date.now(), status = offer(now);
  for (const patch of [{verify:''},{horizon:''},{schedule:'' as const},{start:''},{length:''}])
    assert.equal(previewTiming(status,now,{...timingExample,...patch}).estimate.reservedMs,undefined);
  for (const value of ['0','-1','1.1','1e2','1441',' 1']) {
    const result = previewTiming(status,now,{...timingExample,restore:value});
    assert.equal(result.invalid,'restore');
    assert.equal(result.estimate.start,undefined);
  }
  assert.equal(previewTiming(status,now,{...timingExample,length:'53'}).invalid,'length');
  assert.equal(previewTiming(status,now,{...timingExample,length:'52'}).invalid,undefined);
  assert.match(previewTiming(status,now,{...timingExample,install:'1440'}).hint!,/24 hours/);
});
