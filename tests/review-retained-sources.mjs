// Read-only review aid. It never imports, runs or edits the operator files,
// follows paths inside a receipt, or grants release or installation authority.
import {isDeepStrictEqual as same} from 'node:util';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readEvidenceFile} from '../scripts/release-plan.mjs';
import {retainedServiceUpgrade, checkNewStartupSources} from '../scripts/release-delivery-startup-retained.mjs';

const names = ['contracts.py','produce-startup-inputs.py','qualified-parent.py','qualified-startup.py'];
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && v !== '0'.repeat(64);
export function compareReviewedSources(directory, reviewRef) {
  if(!directory || !digest(reviewRef?.sha256)) throw Error('review-reference-required');
  const bytes = readEvidenceFile(reviewRef);
  const review = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  const hashes = review?.sourceHashes;
  if(review?.status !== 'passed' || review.callContractsReviewed !== true || review.isolationReviewed !== true
    || review.heldBootstrapReviewed !== true || !same(Object.keys(hashes ?? {}).sort(),names)
    || !Object.values(hashes).every(digest) || new Set(Object.values(hashes)).size !== names.length)
    throw Error('four-reviewed-startup-sources-required');
  const sources = {};
  for(const name of names) {
    const ref = {path:join(directory,name),sha256:hashes[name]};
    if(readEvidenceFile(ref).length === 0) throw Error('empty-startup-source');
    sources[name] = hashes[name];
  }
  const rule = retainedServiceUpgrade;
  checkNewStartupSources(sources);
  if(rule.sources && !same(rule.sources,sources)) throw Error('compiled-startup-sources-differ');
  return {scope:'source comparison only',prior:rule.prior,priorBuild:rule.priorBuild,
    version:rule.version,build:rule.build,reviewSha256:reviewRef.sha256,
    pinnedInJavaScript:!!rule.sources,grantsReleaseAuthority:false,sources};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [directory,path,sha256,...rest]=process.argv.slice(2);
  if(!directory || !path || !sha256 || rest.length){
    console.error('Usage: node tests/review-retained-sources.mjs SOURCE_DIRECTORY TECHNICAL_REVIEW_FILE REVIEW_SHA256');
    process.exitCode=2;
  }else{
    try { console.log(JSON.stringify(compareReviewedSources(directory,{path,sha256}),null,2)); }
    catch { console.error('Source comparison failed. Check the separate review, all four original files and the compiled producer identity.'); process.exitCode=1; }
  }
}
