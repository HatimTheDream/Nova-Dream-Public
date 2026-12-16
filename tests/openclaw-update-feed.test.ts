import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenClawUpdateFeed, newerAgentVersion } from '../apps/service/openclaw-update-feed.js';

function fixture() {
  let now = Date.parse('2026-09-24T12:00:00Z'), saved: unknown, calls = 0, installed = '2026.9.2';
  let response = () => new Response(JSON.stringify({ tag_name: 'v2026.9.6', draft: false, prerelease: false, html_url: 'https://github.com/openclaw/openclaw/releases/tag/v2026.9.6' }));
  const options = { installed: () => installed, now: () => now, read: () => saved, write: (value: unknown) => { saved = structuredClone(value); }, fetch: (async (url, init) => {
    calls++; assert.equal(url, 'https://api.github.com/repos/openclaw/openclaw/releases/latest'); assert.equal(init?.redirect,'error'); assert.equal(init?.credentials,'omit'); return response();
  }) as typeof fetch };
  const feed = new OpenClawUpdateFeed(options);
  return { feed, options, calls:()=>calls, advance:(ms:number)=>{now+=ms;}, respond:(value:typeof response)=>{response=value;}, installed:(value:string)=>{installed=value;} };
}
test('official discovery survives reload, coalesces callers and reports real installed/latest versions', async () => {
  const f = fixture(); await Promise.all([f.feed.check(),f.feed.check(true)]); assert.equal(f.calls(),1);
  assert.equal(f.feed.status().state,'available'); assert.equal(f.feed.status().version,'2026.9.6');
  assert.equal(new OpenClawUpdateFeed(f.options).status().state,'available');
  await f.feed.check(true); assert.equal(f.calls(),1);
  f.installed('2026.9.6'); assert.equal(f.feed.status().state,'current');
  f.installed('2026.9.7'); assert.equal(f.feed.status().state,'current');
  f.advance(37*3_600_000); assert.equal(f.feed.status().state,'unavailable');
});
test('failed or invalid release discovery cannot claim up to date or expose stale availability', async () => {
  for (const respond of [()=>{throw Error('offline');},()=>new Response('x'.repeat(128*1024+1)),()=>new Response(JSON.stringify({tag_name:'v2026.9.6',draft:false,prerelease:true,html_url:'https://github.com/openclaw/openclaw/releases/tag/v2026.9.6'})),()=>new Response(JSON.stringify({tag_name:'v2026.9.6',draft:false,prerelease:false,html_url:'https://untrusted.test/'}))]) {
    const f=fixture();await f.feed.check();f.advance(5*60_000);f.respond(respond);await f.feed.check(true);
    assert.equal(f.feed.status().state,'unavailable');assert.equal(f.feed.status().version,undefined);
    assert.equal(new OpenClawUpdateFeed(f.options).status().state,'unavailable');
  }
});
test('stable version ordering uses numeric components and rejects unsupported labels',()=>{
  assert(newerAgentVersion('2026.10.1','2026.9.6'));assert(!newerAgentVersion('2026.9.2','2026.9.6'));
  assert(!newerAgentVersion('2026.9.6-beta.1','2026.9.2'));assert(!newerAgentVersion('latest','2026.9.2'));
});

function release(version: string, tag = `v${version}`) {
  return new Response(JSON.stringify({ tag_name: tag, draft: false, prerelease: false, html_url: `https://github.com/openclaw/openclaw/releases/tag/v${version}` }));
}

test('numeric corrections are ordered after their regular release and before its successor', async () => {
  for (const [older, newer] of [
    ['2026.9.6', '2026.9.6-1'], ['v2026.9.6-2', '2026.9.6-10'], ['2026.9.6-9', 'v2026.9.7'],
    ['2026.9.31', '2026.9.32'], ['2026.12.32-9', '2027.1.1'],
  ]) {
    assert(newerAgentVersion(newer, older)); assert(!newerAgentVersion(older, newer)); assert(!newerAgentVersion(newer, newer));
  }
  const f = fixture(); f.installed('2026.9.6'); f.respond(() => release('2026.9.6-2')); await f.feed.check();
  const seen = new OpenClawUpdateFeed(f.options).status();
  assert.equal(seen.state, 'available'); assert.equal(seen.version, '2026.9.6-2');
  assert.equal(seen.releaseNotesUrl, 'https://github.com/openclaw/openclaw/releases/tag/v2026.9.6-2');
  f.installed('2026.9.6-2'); assert.equal(f.feed.status().state, 'current');
});

test('invalid, noncanonical, preview and extended-stable tags cannot become regular releases through the feed or cache', async () => {
  for (const version of ['2026.9.0','2026.9.33','2026.9.33-2','2026.9.99','2026.0.2','2026.13.1','2026.09.1','2026.9.01','2026.9.9-0','2026.9.9-01','2026.9.9-rc.1','2026.9.9-beta.3','2026.9.9.2','2026.9.9\n','2026.9.9+latest','2026.9.9-11111111111111111111','v2026.9.6']) {
    const f = fixture(); f.respond(() => release(version)); await f.feed.check();
    assert.equal(f.feed.status().state, 'unavailable', version);
    const now = f.options.now();
    f.options.write({ attemptedAt: now, checkedAt: now, version, error: false });
    assert.equal(new OpenClawUpdateFeed(f.options).status().state, 'unavailable', version);
  }
  const f = fixture(); f.respond(() => release('2026.9.6', '2026.9.6')); await f.feed.check();
  assert.equal(f.feed.status().state, 'unavailable');
  const another = fixture(); await another.feed.check(); another.installed('2026.9.34');
  assert.equal(another.feed.status().state,'unavailable');
});

test('a late response after stop cannot overwrite the interrupted check or revive a stale success', async () => {
  const f = fixture(); await f.feed.check(); f.advance(300_000);
  let ready!: (response: Response) => void, writes = 0;
  const feed = new OpenClawUpdateFeed({ ...f.options, fetch: () => new Promise(resolve => { ready = resolve; }),
    write: v => { writes++; f.options.write(v); } });
  const check = feed.check(true);
  assert.equal(feed.status().state, 'checking');
  assert.equal(new OpenClawUpdateFeed(f.options).status().state, 'unavailable');
  feed.stop(); ready(release('2026.10.1')); await check; await feed.check(true);
  assert.equal(writes, 1); assert.equal(feed.status().state, 'unavailable');
  assert.equal(new OpenClawUpdateFeed(f.options).status().state, 'unavailable');
});

test('a backwards clock and a backwards release observation suspend freshness until checked again', async () => {
  const f = fixture(); await f.feed.check(); f.advance(-1);
  assert.equal(f.feed.status().state, 'unavailable');
  await f.feed.check(true); assert.equal(f.feed.status().state, 'available');
  f.advance(300_000); f.respond(() => release('2026.9.5')); await f.feed.check(true);
  assert.equal(f.feed.status().state, 'unavailable');
  f.advance(300_000); f.respond(() => release('2026.9.6-1')); await f.feed.check(true);
  assert.equal(f.feed.status().state, 'available');
});
