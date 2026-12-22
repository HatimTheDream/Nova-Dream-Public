/** Small portable browser-worker primitives; no application dependencies. */
import {createHash} from 'node:crypto';
import {existsSync,lstatSync,fstatSync,readSync,readFileSync,writeFileSync,openSync,closeSync,fsyncSync} from 'node:fs';
import {isAbsolute,dirname,resolve} from 'node:path';
export const canonicalBrowser=value=>JSON.stringify(value,(_key,x)=>x&&typeof x==='object'&&!Array.isArray(x)
  ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
export const sha256=value=>createHash('sha256').update(value).digest('hex');
export const retainedWindowPolicy='one-prior-then-two-targets';
export const normalRemoteLimitMs = 30 * 60000;
// Whole minutes from publication through the last browser observation.
// The fixed reserve absorbs variation. It never renews on a poll or a resume.
export const fullWindowMinutes = Object.freeze({
  publication: 10, handoff: 2, installation: 16, reply: 4, browser: 4, reserve: 9,
});
export const fullRemoteWindowMs = Object.values(fullWindowMinutes).reduce((sum, n) => sum + n, 0) * 60000;

export function verifyRemoteWindow(binding) {
  const { timeoutMs, mode } = binding.options;
  if (mode !== 'remote' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 300000) {
    throw Error('browser-remote-input-invalid');
  }
  if (timeoutMs <= normalRemoteLimitMs) return;
  if (timeoutMs !== fullRemoteWindowMs || !binding.windowPolicy?.qualification
      || ['sessionId', 'publicationContinuation', 'browserPredecessor'].some(key => Object.hasOwn(binding, key))
      || !verifyRetainedWindowPolicy(binding.windowPolicy, binding)) {
    throw Error('browser-full-window-qualification-required');
  }
}

const qualifiedBrowserBuilds = new Map([
  ['2.28.46', '1.0.419'],
  ['2.28.47', '1.0.420'],
  ['2.28.48', '1.0.421'],
  ['2.28.49', '1.0.422'],
  ['2.28.50', '1.0.423'],
  ['2.29.0', '1.0.424'],
  ['2.30.0', '1.0.425'],
  ['2.30.1', '1.0.426'],
  ['2.30.2', '1.0.427'],
  ['2.33.0', '1.0.431'],
  ['2.35.0', '1.0.433'],
  ['2.35.1', '1.0.434'],
  ['2.35.4', '1.0.437'],
  ['2.36.1', '1.0.442'],
  ['2.36.2', '1.0.443'],
  ['2.36.3', '1.0.444'],
  ['2.36.4', '1.0.445'],
  ['2.36.5', '1.0.446'],
  ['2.42.1', '1.0.481'],
  ['2.42.2', '1.0.482'],
  ['2.42.8', '1.0.488'],
]);
export const qualifiedBrowserBuild = version => qualifiedBrowserBuilds.get(version);
export function qualifiedBrowserPrior(targetVersion, prior) {
  // 4.1 follows the service release. Intermediate local builds are not predecessors.
  if (targetVersion === '2.42.8') return prior?.version === '2.42.2' && prior.buildVersion === '1.0.482';
  if (targetVersion === '2.42.2') return prior?.version === '2.42.1' && prior.buildVersion === '1.0.481';
  if (targetVersion === '2.42.1') return prior?.version === '2.36.5' && prior.buildVersion === '1.0.446';
  if (targetVersion === '2.36.5') return prior?.version === '2.36.4' && prior.buildVersion === '1.0.445';
  if (['2.30.0', '2.30.1', '2.30.2', '2.33.0', '2.35.0', '2.35.1', '2.35.4', '2.36.1', '2.36.2', '2.36.3', '2.36.4'].includes(targetVersion)) return prior?.version === '2.29.0' && prior.buildVersion === '1.0.424';
  if (targetVersion === '2.29.0') return prior?.version === '2.28.50' && prior.buildVersion === '1.0.423';
  return prior?.version === '2.28.39' && prior.buildVersion === '1.0.412';
}
export function verifyRetainedWindowPolicy(policy,binding) {
  if(!policy)return false;
  const prior=binding.priorBundledTarget,target=binding.fullTarget,digest=/^[a-f0-9]{64}$/;
  const qualified=policy.qualification;
  const correctTarget=qualified===undefined ? target?.version==='2.28.45'&&target.buildVersion==='1.0.418'
    : target!=null && qualifiedBrowserBuild(target.version)!==undefined
      && target.buildVersion===qualifiedBrowserBuild(target.version) && qualified!==null
      &&['reviewSha256','planSha256','terminalSha256'].every(key=>digest.test(qualified[key]));
  if(policy.kind!==retainedWindowPolicy || binding.route!=='full' || binding.options.mode!=='remote'
    || binding.options.suite!=='tasks-search-focus' || !qualifiedBrowserPrior(target?.version,prior)
    || !correctTarget
    || !digest.test(policy.priorCandidateId) || !digest.test(policy.targetCandidateId) || policy.priorCandidateId===policy.targetCandidateId
    || policy.priorCandidateId!==prior.candidateId || policy.priorCandidateId!==binding.priorCandidateId || policy.targetCandidateId!==target.candidateId)
    throw Error('browser-retained-window-policy-target-changed');
  return true;
}
function referenceInfo(ref,maximum) {
  if(!isAbsolute(ref?.path??'')||!/^[a-f0-9]{64}$/.test(ref?.sha256??''))throw Error('browser-reference-invalid');
  for(let part=resolve(ref.path);;part=dirname(part)){if(lstatSync(part).isSymbolicLink())throw Error('browser-reference-symlink');if(dirname(part)===part)break;}
  const info=lstatSync(ref.path);if(!info.isFile()||info.size>maximum)throw Error('browser-reference-not-bounded-file');
  return info;
}
export function readEvidenceFile(ref,{maximum=2*1024**2}={}) {
  referenceInfo(ref,maximum);
  const bytes=readFileSync(ref.path);if(sha256(bytes)!==ref.sha256)throw Error('browser-reference-sha256-changed');return bytes;
}
/** Binaries can be hundreds of MiB; verify their exact bytes without retaining them. */
export function verifyBrowserTool(ref,{maximum=128*1024**2}={}) {
  const before=referenceInfo(ref,maximum),fd=openSync(ref.path,'r'),digest=createHash('sha256'),chunk=Buffer.allocUnsafe(64*1024);
  const unchanged=info=>info.isFile()&&['dev','ino','size','mtimeMs','ctimeMs'].every(key=>info[key]===before[key]);
  try{
    if(!unchanged(fstatSync(fd)))throw Error('browser-reference-changed-during-read');
    let total=0,count;
    while((count=readSync(fd,chunk,0,chunk.length,null))>0){
      total+=count;if(total>maximum||total>before.size)throw Error('browser-reference-not-bounded-file');
      digest.update(chunk.subarray(0,count));
    }
    if(total!==before.size||!unchanged(fstatSync(fd))||!unchanged(referenceInfo(ref,maximum)))throw Error('browser-reference-changed-during-read');
    if(digest.digest('hex')!==ref.sha256)throw Error('browser-reference-sha256-changed');
    return {path:ref.path,sha256:ref.sha256,bytes:total};
  }finally{closeSync(fd);}
}
export function verifyRemoteBrowserMemory(sample, operationId, milestone) {
  const limit = 2 * 1024 ** 3;
  if (sample?.operationId !== operationId || sample.milestone !== milestone ||
      sample.maxBytes !== limit || !Number.isSafeInteger(sample.peakBytes) ||
      sample.peakBytes <= 0 || sample.peakBytes > Math.floor(limit * 0.8) ||
      typeof sample.events !== 'string') throw Error('browser-memory-headroom-not-verified');
  const events = sample.events.trim().split('\n').map(line => line.split(/\s+/));
  for (const name of ['oom', 'oom_kill', 'oom_group_kill']) {
    const matching = events.filter(([key]) => key === name);
    if (name === 'oom_group_kill' && matching.length === 0) continue;
    if (matching.length !== 1 || matching[0].length !== 2 || matching[0][1] !== '0')
      throw Error('browser-memory-oom-not-clear');
  }
}
export function verifyRetainedPreparation(binding,prepared) {
  if(!verifyRetainedWindowPolicy(binding.windowPolicy,binding))return;
  const window=prepared?.priorWindow;
  if(!window || prepared.secondPage!==undefined || prepared.windowPolicy!==retainedWindowPolicy
    || prepared.twoPriorPages!=='unverified-live' || prepared.priorWindowCount!==1 || prepared.epoch!==binding.epoch || window.epoch!==binding.epoch
    || window.reducedMotion!==true || !Number.isFinite(window.timeOrigin) || window.timeOrigin<=0
    || window.document.candidateId!==binding.priorCandidateId || window.document.frontendId!==binding.priorCandidateId
    || window.document.version!==binding.priorBundledTarget.version || window.document.buildVersion!==binding.priorBundledTarget.buildVersion
    || window.document.assets!==`/__bundled/${binding.priorCandidateId}/` || canonicalBrowser(window.document)!==canonicalBrowser(prepared.document)
    || prepared.bindingSha256!==sha256(canonicalBrowser(binding)) || prepared.draft!==`Nova release verification ${binding.operationId} — retained unsent draft`)
    throw Error('browser-single-prior-preparation-changed');
  verifyRemoteBrowserMemory(prepared.memory,binding.operationId,'prior-draft-ready');
}
export function writeBrowserOnce(path,value) {
  const bytes=canonicalBrowser(value)+'\n';
  if(existsSync(path)){if(readFileSync(path,'utf8')!==bytes)throw Error('browser-original-file-changed');return;}
  const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
