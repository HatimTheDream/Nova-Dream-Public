// Test expectations for full updates using retained startup and browser evidence.
// Never import this file into the delivery engine. It grants no release authority.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import * as startup from '../scripts/release-delivery-startup-retained.mjs';
import {qualifiedBrowserBuild, qualifiedBrowserPrior} from '../scripts/release-delivery-browser-primitives.mjs';

const read = name => JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
const builds = read('docs/release-builds.json');
const seed = {version:'2.29.0', buildVersion:'1.0.424'};
const successor = (sources, version, buildVersion, previousVersion, previousBuild) =>
  ({sources, prior:seed, version, buildVersion, previousVersion, previousBuild});

// The previous numbered build is a negative test, often different from the
// installed predecessor. Keep these independent of the production policies.
export const serviceUpgrade = {
  prior:{version:'2.36.5',buildVersion:'1.0.446'},
  version:'2.42.1',buildVersion:'1.0.481',previousVersion:'2.42.0',previousBuild:'1.0.480',
  sources:startup.retainedServiceUpgrade.sources,
};
export const assistantUpgrade = {
  prior:{version:'2.42.1',buildVersion:'1.0.481'},
  version:'2.42.2',buildVersion:'1.0.482',previousVersion:'2.42.1',previousBuild:'1.0.481',
  sources:startup.retainedAssistantUpgrade.sources,
};
const serviceCases=[serviceUpgrade,assistantUpgrade];
export const retainedReleases = [
  {sources:startup.RETAINED_TARGET_STARTUP_SOURCES, prior:{version:'2.28.50',buildVersion:'1.0.423'},
    ...seed, previousVersion:'2.28.50', previousBuild:'1.0.423'},
  successor(startup.RETAINED_233_STARTUP_SOURCES, '2.33.0','1.0.431','2.32.0','1.0.430'),
  successor(startup.RETAINED_235_STARTUP_SOURCES, '2.35.0','1.0.433','2.34.0','1.0.432'),
  successor(startup.RETAINED_2_35_1_STARTUP_SOURCES, '2.35.1','1.0.434','2.35.0','1.0.433'),
  successor(startup.RETAINED_2_35_4_STARTUP_SOURCES, '2.35.4','1.0.437','2.35.3','1.0.436'),
  successor(startup.RETAINED_2_36_1_STARTUP_SOURCES, '2.36.1','1.0.442','2.36.0','1.0.441'),
  successor(startup.RETAINED_2_36_2_STARTUP_SOURCES, '2.36.2','1.0.443','2.36.1','1.0.442'),
  successor(startup.RETAINED_2_36_3_STARTUP_SOURCES, '2.36.3','1.0.444','2.36.2','1.0.443'),
  successor(startup.RETAINED_2_36_4_STARTUP_SOURCES, '2.36.4','1.0.445','2.36.3','1.0.444'),
  {sources:startup.RETAINED_2_36_5_STARTUP_SOURCES, prior:{version:'2.36.4',buildVersion:'1.0.445'},
    version:'2.36.5',buildVersion:'1.0.446',previousVersion:'2.36.4',previousBuild:'1.0.445'},
  ...serviceCases.filter(row=>row.sources),
];

// Registered transitions still need a distinct four-file review. Do not
// count an unpinned producer as an accepted source or a passing preflight.
const requirements = [...retainedReleases,...serviceCases.filter(row=>!row.sources)];
export function transitionGaps({version, buildVersion}, prior, cases = requirements) {
  const gaps = [];
  for (const app of [prior, {version, buildVersion}]) {
    if (!Object.hasOwn(builds, app.version) || !builds[app.version].includes(app.buildVersion)) gaps.push('Unrecorded version/build ' + app.version + '/' + app.buildVersion);
  }
  const expected = qualifiedBrowserBuild(version);
  if (expected === undefined) gaps.push('No retained browser target registered for ' + version);
  else {
    if (expected !== buildVersion) gaps.push('Browser target expects build ' + expected);
    if (!qualifiedBrowserPrior(version, prior)) gaps.push('Browser policy rejects this predecessor');
  }
  const matches = cases.filter(row => row.version === version);
  if (matches.length !== 1) gaps.push('Expected one retained startup case for ' + version + ', found ' + matches.length);
  else {
    const row = matches[0];
    if (!row.sources) gaps.push('Reviewed startup producer files still required for ' + version);
    if (row.buildVersion !== buildVersion) gaps.push('Startup case expects build ' + row.buildVersion);
    if (row.prior.version !== prior.version || row.prior.buildVersion !== prior.buildVersion)
      gaps.push('Startup case expects predecessor ' + row.prior.version + '/' + row.prior.buildVersion);
  }
  return gaps;
}

// Inspect actual checkout bytes. A normalized comparison would mask the failure
// this is meant to surface before a rehearsal.
export function helperGaps(readBytes = readFileSync) {
  const gaps = [];
  for (const [file, expected] of Object.entries(startup.RETAINED_BINDINGS_STARTUP_HELPERS)) {
    const url = new URL('../deploy/update-runner/' + file, import.meta.url);
    try {
      const bytes = readBytes(url);
      if (createHash('sha256').update(bytes).digest('hex') !== expected) {
        const hint = bytes.includes('\r\n') ? ' (CRLF present, check Git attributes)' : '';
        gaps.push('Retained helper hash mismatch for ' + file + hint);
      }
    } catch (error) {
      gaps.push('Cannot read retained helper ' + file + ' (' + error.code + ')');
    }
  }
  // These workers have hashes pinned by their consumers. Read those sources
  // as data so this diagnostic never loads the operators or runs a worker.
  const consumers = {
    'deploy/update-runner/frontend.py': ['release-frontend-stage.py', 'WORKER_SHA'],
    'deploy/update-runner/request_install.py': ['release-delivery-assistant-full.mjs', 'SAME_SCHEMA60_REQUESTER'],
    'scripts/release-assistant-transport.py': ['release-delivery-assistant-full.mjs', 'SUPPORT'],
    'scripts/release-dependency-local-worker.py': ['release-delivery-dependency-transport.mjs', 'DEPENDENCY_WORKER_SHA'],
    'scripts/release-dependency-metadata-successor.py': ['release-delivery-dependency-transport.mjs', 'DEPENDENCY_SUCCESSOR_SHA'],
    'scripts/release-frontend-executor.py': ['release-frontend-stage.py', 'EXECUTOR_SHA'],
    'scripts/release-frontend-plan.py': ['release-frontend-stage.py', 'PLAN_SHA'],
    'scripts/release-frontend-refresh.py': ['release-delivery-frontend-refresh.mjs', 'frontendRefreshSourceSha256'],
    'scripts/release-retained-feed-dependencies.py': ['release-retained-feed-dependencies.mjs', 'WORKER_SHA']
  };
  for (const [file, [owner, name]] of Object.entries(consumers)) {
    try {
      const bytes = readBytes(new URL('../' + file, import.meta.url));
      const digest = createHash('sha256').update(bytes).digest('hex');
      const consumer = readFileSync(new URL('../scripts/' + owner, import.meta.url), 'utf8');
      // One consumer may pin several workers or retain historical digests.
      // Bind to the named assignment so swapped files cannot pass together.
      const pins = [...consumer.matchAll(/^(?:export\s+)?(?:const\s+)?(\w+)\s*=\s*['"]([a-f0-9]{64})['"];?\s*$/gm)]
        .filter(match => match[1] === name);
      if (pins.length !== 1 || pins[0][2] !== digest) gaps.push('Worker digest mismatch for ' + file + ' in ' + owner + ' (' + name + ')');
    } catch (error) {
      gaps.push('Cannot compare ' + file + ' and ' + owner + ' (' + error.code + ')');
    }
  }
  return gaps;
}

// Exercise the maintained Python predicate with synthetic labels and the
// complete JavaScript source families. No producer, receipt or host is opened.
export function registryGaps(cases = retainedReleases) {
  const python = process.env.NOVA_TEST_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
  const consumer = fileURLToPath(new URL('../scripts/release-startup-retained-proof.py', import.meta.url));
  const gaps = JSON.parse(execFileSync(python, ['-I','-B','-c',`
import json, runpy, sys
policy = runpy.run_path(sys.argv[1])
registered = policy['RETAINED_TARGET_RELEASES']
seen, gaps = set(), []
cases, upgrades = json.load(sys.stdin)
def closed_parent(prior):
    producer = next((digest for digest, (_, v, build) in registered.items()
                     if (v, build) == (prior['version'], prior['buildVersion'])), None)
    return {'adapterSha256': producer, 'purpose': 'qualified-retained-target-release-' + prior['version']}
for upgrade in upgrades:
    targets = {k: {f: upgrade[f] for f in ('version','buildVersion')} for k in ('private','public')}
    try:
        policy['check_retained_service_pair'](upgrade['prior'], targets, closed_parent(upgrade['prior']))
    except RuntimeError as error:
        gaps.append('Python service predecessor mismatch (' + str(error) + ')')
    rule = policy['service_upgrade_for'](upgrade['version'])
    if not rule or rule.get('sources') != upgrade.get('sources'):
        gaps.append('Python service source review differs for ' + upgrade['version'])
for row in cases:
    sources, prior = row['sources'], row['prior']
    producer = sources['qualified-startup.py']
    target = {k: row[k] for k in ('version', 'buildVersion')}
    if producer in seen:
        gaps.append('Repeated startup producer for ' + row['version'])
    seen.add(producer)
    binding = {'prior': prior, 'targets': {'private': target, 'public': target}}
    donor = closed_parent(prior)
    try:
        policy['retained_target_release'](sources, binding, prior, donor)
    except RuntimeError as error:
        gaps.append('Python startup mismatch for ' + row['version'] + ' (' + str(error) + ')')
for producer in registered.keys() - seen:
    gaps.append('Missing test case for Python startup target ' + registered[producer][1])
print(json.dumps(gaps))
`, consumer], {input:JSON.stringify([cases,serviceCases]), encoding:'utf8', windowsHide:true, timeout:15000}));
  for(const row of serviceCases) {
    try { startup.checkRetainedServicePair(row.prior,{private:row,public:row}); }
    catch { gaps.push('JavaScript service predecessor mismatch for ' + row.version); }
  }
  for (const row of cases) {
    const sha256 = row.sources['qualified-startup.py'];
    if (!isDeepStrictEqual(startup.reviewedStartupSources({sha256}), row.sources))
      gaps.push('JavaScript startup source mismatch for ' + row.version);
    for (const issue of transitionGaps(row, row.prior, cases)) gaps.push(row.version + ' · ' + issue);
  }
  return gaps;
}

export function retainedSourceReport(prior) {
  const pkg = read('package.json'), release = read('release.json');
  const target = {version:pkg.version, buildVersion:pkg.edition3.buildVersion};
  const registry = registryGaps();
  const gaps = [...registry, ...helperGaps(), ...transitionGaps(target, prior)];
  if (target.version !== release.version || target.buildVersion !== release.buildVersion)
    gaps.push('Package and release version/build disagree');
  const rule = requirements.find(r => r.version === target.version);
  return {scope:'retained full update source checks only', prior, target,
    browserPolicyMatches:qualifiedBrowserBuild(target.version) === target.buildVersion && qualifiedBrowserPrior(target.version,prior),
    startupPolicyMatches:!!rule && rule.buildVersion === target.buildVersion && rule.prior.version === prior.version && rule.prior.buildVersion === prior.buildVersion,
    startupSourcesPinned:!!rule?.sources && registry.length === 0, grantsReleaseAuthority:false, gaps};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !args.every(v => /^\d+\.\d+\.\d+$/.test(v))) {
    console.error('Usage: node tests/retained-transitions.mjs PRIOR_VERSION PRIOR_BUILD');
    process.exitCode = 2;
  } else {
    const report = retainedSourceReport({version:args[0], buildVersion:args[1]});
    console.log(JSON.stringify(report, null, 2));
    if (report.gaps.length) process.exitCode = 1;
  }
}
