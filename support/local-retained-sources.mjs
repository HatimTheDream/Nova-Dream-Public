// Stage only tracked application inputs for an opt-in local regression test.
// This code has no release authority and never reads a selected workspace.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const inputs = ['apps/client', 'apps/service', 'packages', 'package.json', 'package-lock.json', 'release.json',
  'docs/current-update.json', 'tsconfig.json', 'tsconfig.service.json', 'vite.config.ts',
  'postcss.config.cjs', 'tailwind.original.cjs', 'scripts/interface-typography.cjs'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = path => JSON.parse(readFileSync(path, 'utf8'));

function git(args, input) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: root, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    input, windowsHide: true, timeout: 30000, maxBuffer: 64 * 1024 * 1024,
  });
}

export function localRevisions(prior) {
  assert.match(prior ?? '', /^[a-f0-9]{40}$/, 'Specify the complete trusted local predecessor in NOVA_LOCAL_PRIOR_COMMIT');
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim();
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.notEqual(prior, head, 'This check needs different committed sources');
  git(['merge-base', '--is-ancestor', prior, head]);
  return { prior, head };
}

function stage(source, directory) {
  // Read committed bytes without touching the current index or working tree.
  const entries = git(['ls-tree', '-rz', source, '--', ...inputs]).toString().split('\0').filter(Boolean).map(line => {
    const [, id, name] = /^100(?:644|755) blob ([a-f0-9]{40})\t([a-zA-Z0-9._/-]+)$/.exec(line) ?? [];
    assert(name && name.split('/').every(part => part && part !== '.' && part !== '..'), 'Unexpected source file type or name');
    return { id, name };
  });
  assert(entries.length > 0);
  const blob = git(['cat-file', '--batch'], entries.map(e => e.id).join('\n') + '\n');
  let cursor = 0;
  for (const { id, name } of entries) {
    const eol = blob.indexOf(10, cursor);
    assert(eol > cursor);
    const [objectId, type, size] = blob.toString('ascii', cursor, eol).split(' ');
    assert.equal(objectId, id);
    assert.equal(type, 'blob');
    assert.match(size, /^\d+$/);
    const bytes = blob.subarray(eol + 1, eol + 1 + Number(size));
    assert.equal(createHash('sha1').update('blob ' + size + '\0').update(bytes).digest('hex'), id);
    cursor = eol + 1 + bytes.length;
    assert.equal(blob[cursor++], 10);
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), bytes, { flag: 'wx' });
  }
  assert.equal(cursor, blob.length);
  const pkg = json(join(directory, 'package.json')), release = json(join(directory, 'release.json'));
  assert.equal(pkg.name, 'nova-dream-edition-3');
  const { version } = pkg, { buildVersion, apiVersion, schemaVersion, appId } = pkg.edition3;
  assert.equal(schemaVersion, 60, 'Only the portable schema 60 contract has been checked');
  assert.equal(apiVersion, 1);
  for (const [key, value] of Object.entries({ version, buildVersion, apiVersion, schemaVersion, appId })) assert.equal(release[key], value);
  const lock = json(join(directory, 'package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  return { source, directory, version, buildVersion, schemaVersion, apiVersion, lock,
    inputsSha256: digest(JSON.stringify(entries)), inputCount: entries.length };
}

function dependencies(lock) {
  const copy = structuredClone(lock);
  delete copy.version;
  delete copy.packages[''].version;
  return copy;
}

function clientDigest(directory) {
  const rows = [];
  const scan = (base, prefix) => {
    for (const name of readdirSync(base).sort()) {
      const path = join(base, name), stat = lstatSync(path);
      if (stat.isDirectory()) scan(path, prefix + name + '/');
      else { assert(stat.isFile()); rows.push([prefix + name, digest(readFileSync(path))]); }
    }
  };
  scan(directory, '');
  return digest(JSON.stringify(rows));
}

async function prepare(app) {
  const cwd = process.cwd();
  // The stage lives below a fresh temporary folder. No user dotenv or packaged
  // install is loaded. The source uses the checkout's existing dependencies.
  const clientDirectory = join(app.directory, 'client-preview');
  process.chdir(app.directory);
  try {
    await build({ configFile: join(app.directory, 'vite.config.ts'), configLoader: 'runner', envFile: false,
      // Keep the dependency junction's staged name in Vite's manifest. Resolving
      // it to the original checkout puts machine-specific paths into the digest.
      resolve: { preserveSymlinks: true }, logLevel: 'error', cacheDir: join(app.directory, 'cache'),
      build: { outDir: clientDirectory, emptyOutDir: false, reportCompressedSize: false } });
  } finally { process.chdir(cwd); }
  const { startWorkspaceHost } = await import(pathToFileURL(join(app.directory, 'apps/service/workspace-host.ts')).href);
  const manifest = json(join(clientDirectory, '.vite/manifest.json'));
  for (const row of Object.values(manifest)) {
    if (!row.src) continue;
    const path = relative(dirname(app.directory), resolve(app.directory, 'apps/client', row.src));
    assert(!isAbsolute(row.src) && !isAbsolute(path) && !path.startsWith('..'), 'Vite manifest escaped the isolated source layout');
  }
  const clientSha256 = clientDigest(clientDirectory);
  // A source-level test identity. Never emit a production candidate manifest.
  const candidateId = digest(['local-source-only', app.inputsSha256, clientSha256].join('\n'));
  const identity = { version: app.version, buildVersion: app.buildVersion, candidateId };
  return { ...app, identity, clientDirectory, clientSha256, startWorkspaceHost };
}

export async function preparePair(scratch, revisions) {
  const prior = stage(revisions.prior, join(scratch, 'prior')), target = stage(revisions.head, join(scratch, 'target'));
  const expected = dependencies(json(join(root, 'package-lock.json')));
  for (const app of [prior, target]) assert.deepEqual(dependencies(app.lock), expected, 'A dependency change needs an independent toolchain check');
  assert.notEqual(prior.version, target.version);
  assert.notEqual(prior.buildVersion, target.buildVersion);
  const link = join(scratch, 'node_modules'), installed = realpathSync(resolve(root, 'node_modules'));
  symlinkSync(installed, link, process.platform === 'win32' ? 'junction' : 'dir');
  const detach = () => {
    assert(lstatSync(link).isSymbolicLink() && realpathSync(link) === installed);
    unlinkSync(link);
  };
  try {
    return { prior: await prepare(prior), target: await prepare(target), detach };
  } catch (error) { detach(); throw error; }
}
