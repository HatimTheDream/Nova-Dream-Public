/** Read-only, committed-source triage. Only authenticated compiled artifacts can
 * choose a delivery route. This comparison can rule out a route, never admit it. */
import { isDeepStrictEqual } from 'node:util';
import { frontendSourceRole, normalizedFrontendInput } from './frontend-contract.mjs';

const need = (ok, reason) => { if (!ok) throw Error(reason); };
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const metadata = ['package.json', 'package-lock.json', 'release.json'];

/** Only independent, read-only operations belong here. Always drain both tasks
 * on refusal. Keep private/public ordering independent of completion order. */
export async function readBothEditions(read) {
  const sides = ['private', 'public'];
  const results = await Promise.allSettled(sides.map(async side => read(side)));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return Object.fromEntries(sides.map((side, index) => [side, results[index].value]));
}

function classifyDiff(raw, prefix) {
  const entries = raw.split('\0');
  need(entries.pop() === '' && entries.length % 2 === 0, 'invalid-source-comparison');
  const counts = { browser: 0, excluded: 0, metadata: 0, service: 0 };
  const reasons = new Set();
  for (let index = 0; index < entries.length; index += 2) {
    const parsed = /^:(\d{6}) (\d{6}) [a-f0-9]{40} [a-f0-9]{40} ([ADMT])$/.exec(entries[index]);
    const file = entries[index + 1];
    need(parsed && file && !file.includes('\uFFFD'), 'invalid-source-comparison-entry');
    if (!file.startsWith(prefix) && !file.startsWith('.github/')) continue;
    const path = file.startsWith(prefix) ? file.slice(prefix.length) : file;
    const regular = parsed.slice(1, 3).every(mode => ['000000', '100644', '100755'].includes(mode));
    const role = regular ? frontendSourceRole(path) : 'service';
    counts[role]++;
    if (role === 'service') reasons.add(!regular ? 'non-regular-file'
      : path.startsWith('.github/') ? 'workflow-or-repository-input'
      : path.startsWith('scripts/') || path.startsWith('deploy/') ? 'release-or-build-tool'
      : path.startsWith('apps/client/') ? 'client-core-or-unknown-asset' : 'service-or-unknown-input');
  }
  return { counts, reasons };
}

async function readMetadata(git, commit, prefix) {
  const files = {};
  for (const name of metadata) {
    files[name] = await git(['show', '--no-textconv', commit + ':' + prefix + name], { binary: true });
  }
  const pkg = JSON.parse(files['package.json']);
  need(pkg.name === 'nova-dream-edition-3' && [pkg.version, pkg.edition3?.buildVersion]
    .every(value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value)), 'invalid-preview-package');
  return { version: pkg.version, buildVersion: pkg.edition3.buildVersion,
    normalized: metadata.map(name => normalizedFrontendInput(name, files[name], pkg)) };
}

export async function compareDeliverySources({ sources, bases, gitFor }) {
  const editions = await readBothEditions(async side => {
    const source = sources[side], capsule = bases[side].manifest.frontendCompatibility;
    const from = capsule?.sourceRevision, to = source.commit;
    need(revision(from) && revision(to), 'source-comparison-commit-required');
    const git = gitFor(side), prefix = side === 'private' ? 'edition3/' : '';
    await git(['merge-base', '--is-ancestor', from, to]);
    const diff = await git(['diff', '--raw', '-z', '--no-relative', '--no-abbrev', '--no-renames',
      '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', from, to, '--']);
    const { counts, reasons } = classifyDiff(diff, prefix);
    if (capsule.format !== 2 || capsule.eligibility !== 'client-behavior'
      || !/^[0-9a-f]{64}$/.test(capsule.serviceInputsSha256 ?? '')) reasons.add('incompatible-service-capsule');
    const next = await readMetadata(git, to, prefix);
    if (counts.metadata && !isDeepStrictEqual((await readMetadata(git, from, prefix)).normalized, next.normalized))
      reasons.add('package-or-dependency-input');
    return { from, to, version: next.version, buildVersion: next.buildVersion, counts, reasons: [...reasons].sort() };
  });
  need(editions.private.version === editions.public.version && editions.private.buildVersion === editions.public.buildVersion,
    'source-comparison-versions-differ');
  return { format: 1, kind: 'nova-delivery-source-preview', readOnly: true, deliveryAuthorized: false,
    recommendation: Object.values(editions).some(value => value.reasons.length) ? 'full-required' : 'frontend-candidate',
    editions };
}
