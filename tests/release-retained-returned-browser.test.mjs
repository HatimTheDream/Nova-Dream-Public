import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {verifyAcceptedBrowserRecord, verifyLinkedBrowserRecord, linkedBrowserBinding}
  from '../scripts/release-delivery-browser-continuation.mjs';
import {canonicalBrowser, sha256} from '../scripts/release-delivery-browser-primitives.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const sessionId = '944c960d-ee98-53f8-acdc-be11fe2e2986';

function fixture(t) {
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, 'nova-retained-return-'));
  t.after(() => {
    assert.equal(dirname(dir), parent);
    rmSync(dir, {recursive:true, force:true});
  });
  let number = 0;
  function pin(value) {
    const raw = canonicalBrowser(value) + '\n';
    const path = join(dir, (++number) + '.json');
    writeFileSync(path, raw, {flag:'wx'});
    return {path, sha256:sha256(raw)};
  }

  const candidate = sha256('prior'), target = sha256('target'), epoch = 'fixture-epoch';
  const kind = 'one-prior-then-two-targets';
  const base = {
    format:1, operationId:id, priorCandidateId:candidate, route:'full', epoch,
    options:{mode:'remote', suite:'tasks-search-focus', timeoutMs:1800000},
    priorBundledTarget:{candidateId:candidate, version:'2.28.50', buildVersion:'1.0.423'},
    fullTarget:{candidateId:target, version:'2.29.0', buildVersion:'1.0.424'},
    windowPolicy:{kind, priorCandidateId:candidate, targetCandidateId:target,
      qualification:{reviewSha256:sha256('review'), planSha256:sha256('plan'), terminalSha256:sha256('closed')}},
  };
  const prior = {binding:base, startedAtMs:100, deadlineAtMs:1800100};
  const predecessor = pin(prior), unit = 'nova-browser-' + id + '.service';
  const document = {...base.priorBundledTarget, frontendId:candidate, assets:'/__bundled/' + candidate + '/'};
  const prepared = {
    format:1, kind:'nova-pre-promotion-browser', startedAtMs:10000, document, windowPolicy:kind,
    twoPriorPages:'unverified-live', priorWindowCount:1, epoch,
    priorWindow:{epoch, reducedMotion:true, timeOrigin:1, document}, bindingSha256:sha256(canonicalBrowser(base)),
    draft:'Nova release verification ' + id + ' — retained unsent draft',
    memory:{operationId:id, milestone:'prior-draft-ready', maxBytes:2147483648, peakBytes:250000,
      events:'oom 0\noom_kill 0\n'},
  };
  const active = {
    operationId:id, originalSha256:predecessor.sha256, deadlineAtMs:prior.deadlineAtMs, observedAtMs:20000,
    runtimeMaxUsec:1780000000, invocationId:'b'.repeat(32), unit, controlGroup:'/system.slice/' + unit,
    mainPid:100, processStartTicks:2, memberVerified:true, killMode:'control-group',
    memoryHighBytes:1476395008, memoryMaxBytes:2147483648,
  };
  const status = {
    state:'observed', operationId:id, originalSha256:predecessor.sha256, observedAtMs:1810000,
    files:{
      prepared, acceptance:null,
      failed:{operationId:id, reason:'browser-original-deadline-exhausted', atMs:1800200},
      closed:{operationId:id, browserClosed:true, tunnelClosed:true, atMs:1800300},
      'worker-identity':{operationId:id, pid:100, originalSha256:predecessor.sha256},
    },
    unitState:'MainPID=0\nActiveState=inactive\n', ownedPids:[],
    expiry:{termination:'worker-deadline', active, originalProcessClosed:true, groupEmpty:true, noAcceptanceRequest:true},
  };
  // Re-pin inner changes so that negative cases exercise semantics as well as hashes.
  function build(changeStatus = () => {}, changeRequest = () => {}) {
    const snapshot = structuredClone(status);
    changeStatus(snapshot);
    snapshot.activeIdentity = pin(snapshot.expiry.active);
    const browser = {predecessor, status:pin(snapshot), successorSessionId:sessionId};
    const preparedBrowser = pin(snapshot.files.prepared);
    const request = {format:1, kind:'nova-returned-publication-inputs-request', operationId:id, browser, preparedBrowser};
    const submitted = structuredClone(request);
    changeRequest(submitted);
    const grant = {request:pin(submitted), issuedAtMs:1820000, expiresAtMs:6000000,
      returnedBrowser:{prepared:preparedBrowser, expiry:snapshot.expiry}};
    const binding = {...structuredClone(base), sessionId, browserPredecessor:{original:predecessor, status:browser.status},
      publicationContinuation:grant};
    return {original:{binding, startedAtMs:1830000, deadlineAtMs:3630000}, browser, grant};
  }
  return {build, base};
}

test('accept a completed 2.29 return in historical profiles only', t => {
  const {build, base} = fixture(t);
  const {original, browser, grant} = build();
  assert.equal(verifyAcceptedBrowserRecord(original, id), original);
  assert.throws(() => verifyLinkedBrowserRecord(original), /successor-record-invalid/);
  assert.throws(() => linkedBrowserBinding(base, browser, {...grant, browser, kind:'nova-returned-publication-inputs-grant'}),
    /successor-grant-changed/);
  assert.throws(() => verifyAcceptedBrowserRecord(original, sessionId), /returned-profile/);
  const ordinary = {binding:base};
  assert.equal(verifyAcceptedBrowserRecord(ordinary, id), ordinary);
});

test('require predecessor closure, worker identity and retained unsent draft even with new hashes', t => {
  const {build} = fixture(t);
  for (const [change, reason] of [
    [s => {s.files.closed.tunnelClosed = false;}, /successor-closed/],
    [s => {s.ownedPids.push(100);}, /owned-closure/],
    [s => {s.files.failed.atMs = 20;}, /expired-failure/],
    [s => {s.files.acceptance = {};}, /owned-closure/],
    [s => {s.expiry.groupEmpty = 1;}, /returned-expiry/],
    [s => {s.expiry.termination = 'systemd-runtime-limit';}, /returned-expiry/],
    [s => {s.expiry.active.runtimeMaxUsec += 1;}, /returned-worker/],
    [s => {s.expiry.active.controlGroup = '/different';}, /returned-worker/],
    [s => {s.expiry.active.mainPid += 1;}, /returned-worker/],
    [s => {s.files['worker-identity'].originalSha256 = sha256('different');}, /returned-worker/],
    [s => {s.files.prepared.startedAtMs = 21000;}, /returned-preparation/],
    [s => {s.files.prepared.draft = 'changed';}, /single-prior-preparation/],
  ]) assert.throws(() => verifyAcceptedBrowserRecord(build(change).original, id), reason);
});

test('bind the exact historical request, target, session and deadline', t => {
  const {build} = fixture(t);
  for (const change of [
    q => {q.operationId = sessionId;},
    q => {q.browser.status.sha256 = sha256('other status');},
    q => {q.preparedBrowser.sha256 = sha256('other proof');},
    q => {q.browserWindowRecovery = true;},
  ]) assert.throws(() => verifyAcceptedBrowserRecord(build(undefined, change).original, id), /returned-request/);
  for (const [change, reason] of [
    [x => {x.original.binding.sessionId = id;}, /returned-profile/],
    [x => {x.original.binding.fullTarget.version = '2.36.1';}, /returned-profile/],
    [x => {x.original.binding.fullTarget.version = '2.36.2';}, /returned-profile/],
    [x => {x.original.binding.fullTarget.version = '2.36.3';}, /returned-profile/],
    [x => {x.original.binding.fullTarget.version = '2.36.4';}, /returned-profile/],
    [x => {x.original.binding.fullTarget.version = '2.36.5';}, /returned-profile/],
    [x => {x.grant.browserReservation = {};}, /returned-record/],
    [x => {x.grant.issuedAtMs = 1800300;}, /returned-clock/],
    [x => {x.grant.expiresAtMs = x.original.deadlineAtMs - 1;}, /returned-clock/],
    [x => {x.original.deadlineAtMs += 1;}, /returned-clock/],
    [x => {x.grant.returnedBrowser.expiry.noAcceptanceRequest = false;}, /returned-expiry/],
  ]) {
    const value = build();
    change(value);
    assert.throws(() => verifyAcceptedBrowserRecord(value.original, id), reason);
  }
  const {original, grant} = build();
  writeFileSync(grant.request.path, '{}\n');
  assert.throws(() => verifyAcceptedBrowserRecord(original, id), /hash|sha256|changed/i);
});
