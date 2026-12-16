import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,writeFileSync,appendFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sha256} from '../scripts/release-plan.mjs';
import {retainedServiceUpgrade} from '../scripts/release-delivery-startup-retained.mjs';
import {compareReviewedSources} from './review-retained-sources.mjs';

test('4.1 source comparison reads only the four original files and grants no authority', t=>{
  const root=mkdtempSync(join(tmpdir(),'review-operator-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const sourceHashes={};
  for(const name of ['contracts.py','produce-startup-inputs.py','qualified-parent.py','qualified-startup.py']){
    const bytes=Buffer.from('raise AssertionError("must never run '+name+'")\n');
    writeFileSync(join(root,name),bytes);
    sourceHashes[name]=sha256(bytes);
  }
  const review={status:'passed',callContractsReviewed:true,isolationReviewed:true,heldBootstrapReviewed:true,sourceHashes};
  const save=data=>{
    const path=join(root,'review.json'),bytes=Buffer.from(JSON.stringify(data));
    writeFileSync(path,bytes);return {path,sha256:sha256(bytes)};
  };
  for(const changes of [{status:'pending'},{isolationReviewed:false},{heldBootstrapReviewed:false},
    {callContractsReviewed:false},{sourceHashes:{...sourceHashes,'extra':'5'.repeat(64)}},{sourceHashes:{}}]){
    assert.throws(()=>compareReviewedSources(root,save({...review,...changes})),/four-reviewed/);
  }
  const ref=save(review);
  if(retainedServiceUpgrade.sources){
    assert.throws(()=>compareReviewedSources(root,ref),/compiled-startup-sources-differ/);
  }else{
    const result=compareReviewedSources(root,ref);
    assert.deepEqual(result.sources,sourceHashes);
    assert.equal(result.grantsReleaseAuthority,false);
    assert.equal(result.pinnedInJavaScript,false);
    assert(!JSON.stringify(result).includes(root));
  }
  assert.throws(()=>compareReviewedSources(root,{...ref,sha256:'c'.repeat(64)}),/evidence-hash-changed/);
  for(const name of Object.keys(sourceHashes)){
    const path=join(root,name),before=readFileSync(path);
    appendFileSync(path,' ');
    assert.throws(()=>compareReviewedSources(root,ref),/evidence-hash-changed/);
    writeFileSync(path,before);
  }
});
