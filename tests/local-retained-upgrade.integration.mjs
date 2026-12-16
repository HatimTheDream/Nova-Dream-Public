// Opt-in only. Same-schema local source regression, never a release qualification.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { priorArchive, restoreIsolated, checkFallback, preservePrior, checkRollback } from '../support/local-retained-recovery.mjs';
import { localRevisions, preparePair } from '../support/local-retained-sources.mjs';
import { openSource, closeSource, seed, challenge, savePlanner, compare, settled } from '../support/local-retained-service.mjs';
import { documentWindow, draft, ownedDraftCleanup, ready, tasks, verifyBrowserTransition,
  verifyInitialBrowserIdentity } from '../scripts/release-delivery-browser-checks.mjs';
import { retainedWindowPolicy } from '../scripts/release-delivery-browser-primitives.mjs';

function verifierDigest() {
  const hash = createHash('sha256');
  for (const name of ['tests/local-retained-upgrade.integration.mjs', 'support/local-retained-sources.mjs',
    'support/local-retained-service.mjs', 'support/local-retained-recovery.mjs',
    'scripts/release-delivery-browser-checks.mjs', 'scripts/release-delivery-browser-primitives.mjs']) {
    const bytes = readFileSync(new URL('../' + name, import.meta.url));
    hash.update(name + ':' + bytes.length + '\n').update(bytes);
  }
  return hash.digest('hex');
}

test('A retained source upgrade protects the original browser, server draft and portable work through restart', async t => {
  const browserFile = process.env.NOVA_LOCAL_BROWSER;
  assert(browserFile && isAbsolute(browserFile) && lstatSync(browserFile).isFile(), 'NOVA_LOCAL_BROWSER must point to a local Chromium executable');
  assert(!Object.keys(process.env).some(k => /^(E3_|OPENCLAW_|OPEN_METEO_|NOVA_GIT_TOKEN)/i.test(k)), 'Start without service or account configuration');
  const revisions = localRevisions(process.env.NOVA_LOCAL_PRIOR_COMMIT);
  const require = createRequire(import.meta.url), { chromium } = require('playwright');
  const verifierSha256 = verifierDigest();
  const tools = { node: process.versions.node, platform: process.platform, arch: process.arch,
    playwright: require('playwright/package.json').version, vite: require('vite/package.json').version,
    tsx: require('tsx/package.json').version };
  // Edge requires valid Windows shell locations even with a fresh, Playwright-owned profile.
  const browserEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(SystemRoot|SystemDrive|PATH|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|ProgramData|ProgramFiles.*|PROCESSOR_ARCHITECTURE|APPDATA|LOCALAPPDATA|USERPROFILE)$/i.test(key)));
  const parent = realpathSync(tmpdir()), scratch = mkdtempSync(join(parent, 'nova-source-'));
  const workspace = join(scratch, 'workspace');
  const original = globalThis.fetch, denied = [], pageErrors = [];
  globalThis.fetch = async () => { denied.push('service-fetch'); throw Error('No outbound fetch in the local fixture'); };
  const home = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'];
  const saved = home.map(k => process.env[k]);
  for (const key of home) process.env[key] = scratch;

  let pair, browser, host, context, passed = false;
  const phases = [];
  const phase = step => { phases.push(step); t.diagnostic(step); };
  try {
    pair = await preparePair(scratch, revisions);
    const { prior, target } = pair;
    assert.notEqual(prior.identity.candidateId, target.identity.candidateId);
    phase('distinct-local-sources');
    host = await openSource(prior, workspace, 0);
    const baseUrl = host.origin, port = Number(new URL(baseUrl).port);
    browser = await chromium.launch({ executablePath: browserFile, headless: true, env: browserEnv,
      args: ['--disable-background-networking', '--disable-sync', '--disable-extensions', '--no-first-run'] });
    tools.browser = browser.version();
    context = await browser.newContext({ viewport: { width: 1260, height: 840 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    context.setDefaultTimeout(10000);
    context.on('page', page => page.on('pageerror', error => pageErrors.push(error.message)));
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === baseUrl && (req.method() === 'GET' || req.method() === 'POST' &&
        ['/api/session', '/api/assistant/state'].includes(url.pathname))) return route.continue();
      denied.push(url.origin === baseUrl ? req.method() + ' ' + url.pathname : 'external-browser-request');
      return route.abort();
    });

    const work = await seed(context, host, prior);
    const oldPage = await context.newPage();
    await oldPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const initial = await ready(oldPage, baseUrl);
    const binding = { route: 'full', epoch: work.draft.epoch, priorCandidateId: prior.identity.candidateId,
      priorBundledTarget: prior.identity, fullTarget: target.identity, windowPolicy: retainedWindowPolicy };
    verifyInitialBrowserIdentity(initial, binding);
    await tasks(oldPage);
    const field = await draft(oldPage), writing = 'Unsent ✨ ' + randomUUID();
    assert.equal(await field.inputValue(), '');
    await field.fill(writing);
    assert.equal(await field.inputValue(), writing);
    const prepared = { document: initial.identity, priorWindow: await documentWindow(oldPage, initial.epoch), draft: writing, epoch: initial.epoch };
    assert.equal(context.pages().length, 1);
    const baseline = await settled(host, prior, workspace, work);
    const archive = await priorArchive(host, prior);
    phase('one-prior-document-and-unsent-draft');
    await closeSource(host); host = undefined;

    const preserved = preservePrior(scratch);
    host = await openSource(target, workspace, port);
    assert.equal(host.origin, baseUrl);
    const health = await context.request.get(baseUrl + '/api/health').then(r => r.json());
    assert.notEqual(health.processIdentity, initial.health.processIdentity);
    compare(await settled(host, target, workspace, work), baseline);
    phase('portable-first-start');
    await challenge(context, baseUrl, prior, target, work);
    phase('refuse-old-client-conflicting-request-stale-epoch-and-revision');
    const { newPage } = await verifyBrowserTransition(context, oldPage, prepared,
      { baseUrl, suite: 'tasks-search-focus' }, { installedHealth: health, route: 'full' }, target.identity,
      phase, () => {}, binding);
    compare(await settled(host, target, workspace, work), baseline);
    await newPage.close();
    const reviewed = await savePlanner(context, baseUrl, target, work, baseline);
    compare(await settled(host, target, workspace, work), reviewed);
    phase('match-retained-planner-on-target');
    await closeSource(host); host = undefined;

    host = await openSource(target, workspace, port);
    assert.equal(host.origin, baseUrl);
    await oldPage.reload({ waitUntil: 'domcontentloaded' });
    const restarted = await ready(oldPage, baseUrl);
    assert.notEqual(restarted.health.processIdentity, health.processIdentity);
    assert.equal(restarted.epoch, initial.epoch);
    assert.deepEqual(restarted.identity, { ...prepared.document, candidateId: target.identity.candidateId,
      frontendId: target.identity.candidateId, version: target.version, buildVersion: target.buildVersion,
      assets: '/__bundled/' + target.identity.candidateId + '/' });
    await tasks(oldPage);
    assert.equal(await (await draft(oldPage)).inputValue(), writing);
    await challenge(context, baseUrl, prior, target, work);
    compare(await settled(host, target, workspace, work), reviewed);
    phase('same-source-restart-and-draft-reload');
    await ownedDraftCleanup(oldPage, writing);
    phase('owned-draft-cleaned');
    await oldPage.close();
    const restore = await restoreIsolated(host, context, target, work, workspace, archive, phase);
    await closeSource(host); host = undefined;
    await checkFallback(restore, target, workspace, work, port);
    phase('failed-recovery-start-reopens-the-intact-original');
    await checkRollback(context, pair, preserved, work, baseline);
    phase('refused-target-start-and-preserved-prior-restart');
    await context.close(); context = undefined;
    await browser.close(); browser = undefined;
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(denied, []);
    const record = app => ({ source: app.source, version: app.version, build: app.buildVersion,
      inputsSha256: app.inputsSha256, clientSha256: app.clientSha256, count: app.inputCount });
    assert.equal(verifierDigest(), verifierSha256);
    t.diagnostic(JSON.stringify({ tools, verifierSha256, prior: record(prior), target: record(target), phases,
      authority: 'none', syntheticOnly: true, nativeRuntimeQualified: false, hostedReleaseQualified: false }));
    passed = true;
  } finally {
    const failures = [];
    for (const close of [() => context?.close(), () => browser?.close(), () => host && closeSource(host), () => pair?.detach()]) {
      try { await close(); } catch (e) { failures.push(e); }
    }
    globalThis.fetch = original;
    home.forEach((name, i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
    if (!passed || failures.length) t.diagnostic(JSON.stringify({ kept: basename(scratch), phases, denied, pageErrors }));
    else {
      assert.equal(dirname(realpathSync(scratch)), parent);
      assert(/^nova-source-[a-zA-Z0-9]{6}$/.test(basename(scratch)) && !lstatSync(scratch).isSymbolicLink());
      rmSync(scratch, { recursive: true });
    }
    if (failures.length) throw new AggregateError(failures, 'Local source test retained a cleanup failure');
  }
});
