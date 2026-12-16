import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {checkNewStartupSources, QUALIFIED_STARTUP_SOURCES, SAME_SCHEMA60_STARTUP_SOURCES,
  PARKED_CAPTURE_STARTUP_SOURCES, DEFERRED_CAPTURE_STARTUP_SOURCES, RETIRED_RECAPTURE_STARTUP_SOURCES}
  from '../scripts/release-delivery-startup-retained.mjs';
import {helperGaps, registryGaps, retainedReleases, transitionGaps, serviceUpgrade, assistantUpgrade} from './retained-transitions.mjs';

test('pinned update helpers check out byte-for-byte on this platform', () => {
  assert.deepEqual(helperGaps(), []);
});

test('two swapped files with valid digests in the same consumer still fail', () => {
  const plan = 'release-frontend-plan.py', executor = 'release-frontend-executor.py';
  const gaps = helperGaps(url => {
    if (url.pathname.endsWith('/' + plan)) return readFileSync(new URL(executor, url));
    if (url.pathname.endsWith('/' + executor)) return readFileSync(new URL(plan, url));
    return readFileSync(url);
  });
  assert.equal(gaps.length, 2);
  assert.ok(gaps.some(issue => issue.includes(plan) && issue.includes('PLAN_SHA')));
  assert.ok(gaps.some(issue => issue.includes(executor) && issue.includes('EXECUTOR_SHA')));
});

test('retained startup source families and browser policies agree with recorded builds', () => {
  assert.deepEqual(registryGaps(), []);
});

test('a nearby build or a missing registration cannot stand in for the proposed update', () => {
  const row = retainedReleases.at(-1);
  assert.deepEqual(transitionGaps(row, row.prior), []);
  assert.ok(transitionGaps(row, {...row.prior, buildVersion:row.buildVersion}).some(gap => gap.startsWith('Browser policy')));
  assert.ok(transitionGaps({...row, buildVersion:row.prior.buildVersion}, row.prior).some(gap => gap.startsWith('Browser target')));
  assert.ok(transitionGaps(row, row.prior, retainedReleases.slice(0,-1)).length);
  assert.ok(transitionGaps({version:'999.0.0',buildVersion:'1.0.0'}, row.prior).length);
});

test('one changed source, a crossed target and a missing Python case are reported together', () => {
  const rows = structuredClone(retainedReleases);
  const missing = rows.pop();
  rows[1].sources['contracts.py'] = '0'.repeat(64);
  rows[2].buildVersion = rows[1].buildVersion;
  const gaps = registryGaps(rows);
  assert.ok(gaps.some(g => g.includes('Python startup mismatch for ' + rows[1].version)));
  assert.ok(gaps.some(g => g.includes('JavaScript startup source mismatch for ' + rows[1].version)));
  assert.ok(gaps.some(g => g.includes('Python startup mismatch for ' + rows[2].version)));
  assert.ok(gaps.some(g => g.includes('Missing test case for Python startup target ' + missing.version)));
});


test('4.1 registration rejects reused runners even with different companion files',()=>{
  const family = Object.fromEntries(Object.keys(QUALIFIED_STARTUP_SOURCES).map((k,i)=>[k,String(i+1).repeat(64)]));
  checkNewStartupSources(family);
  for(const previous of [QUALIFIED_STARTUP_SOURCES,SAME_SCHEMA60_STARTUP_SOURCES,
    PARKED_CAPTURE_STARTUP_SOURCES,DEFERRED_CAPTURE_STARTUP_SOURCES,RETIRED_RECAPTURE_STARTUP_SOURCES,
    ...retainedReleases.map(r=>r.sources)]){
    assert.throws(()=>checkNewStartupSources({...family,'qualified-startup.py':previous['qualified-startup.py']}),/producer-invalid/);
  }
  for(const bad of [null,{}, {...family,'contracts.py':'0'.repeat(64)}, {...family,extra:'b'.repeat(64)},
    {...family,'contracts.py':family['qualified-parent.py']}])
    assert.throws(()=>checkNewStartupSources(bad),/producer-invalid/);
});

test('the Assistant successor requires the installed 4.1 pair and its own reviewed family',()=>{
  const {prior,sources}=assistantUpgrade;
  assert.deepEqual(prior,{version:'2.42.1',buildVersion:'1.0.481'});
  assert.deepEqual(transitionGaps(assistantUpgrade,prior),[]);
  assert.notEqual(sources['qualified-startup.py'],serviceUpgrade.sources['qualified-startup.py']);
  assert.deepEqual(transitionGaps(assistantUpgrade,prior,[{...assistantUpgrade,sources:undefined}]),
    ['Reviewed startup producer files still required for 2.42.2']);
  for (const wrong of [serviceUpgrade.prior,{...prior,buildVersion:'1.0.480'}]){
    const gaps=transitionGaps(assistantUpgrade,wrong);
    assert.ok(gaps.some(g=>g.startsWith('Browser policy rejects')));
    assert.ok(gaps.some(g=>g.startsWith('Startup case expects predecessor')));
  }
});

test('4.1 has a distinct installed service pair and never infers producer authority from it',()=>{
  const {prior,version,buildVersion,sources}=serviceUpgrade;
  assert.deepEqual(prior,{version:'2.36.5',buildVersion:'1.0.446'});
  assert.equal(version,'2.42.1');
  assert.equal(buildVersion,'1.0.481');
  const missing='Reviewed startup producer files still required for 2.42.1';
  assert.deepEqual(transitionGaps(serviceUpgrade,prior),sources?[]:[missing]);
  assert.deepEqual(transitionGaps(serviceUpgrade,prior,[{...serviceUpgrade,sources:undefined}]),[missing]);
  for(const wrong of [{version:'2.42.0',buildVersion:'1.0.480'},{version:'2.36.3',buildVersion:'1.0.444'},{version:'2.36.4',buildVersion:'1.0.445'},{version:'2.29.0',buildVersion:'1.0.424'},{version:'2.41.10',buildVersion:'1.0.479'},{...prior,buildVersion:'1.0.443'}]){
    const gaps=transitionGaps(serviceUpgrade,wrong);
    assert.ok(gaps.some(g=>g.startsWith('Browser policy rejects')));
    assert.ok(gaps.some(g=>g.startsWith('Startup case expects predecessor')));
  }
  const wrongBuild=transitionGaps({...serviceUpgrade,buildVersion:'1.0.479'},prior);
  assert.ok(wrongBuild.some(g=>g.startsWith('Browser target expects')));
  assert.ok(wrongBuild.some(g=>g.startsWith('Startup case expects build')));
});
