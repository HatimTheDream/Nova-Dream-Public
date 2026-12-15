import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {sha256} from '../scripts/release-plan.mjs';
import {reviewedPowerShellPin,verifyWindowsObservation} from '../scripts/release-windows-tools.mjs';

const pin=sha256('reviewed Windows component');
test('Windows preflight reads only the hash-bound helper, without executing it or selecting a new pin',t=>{
  const dir=mkdtempSync(join(tmpdir(),'nova-tool-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const runner={path:join(dir,'runner.py')};
  const helper=join(dir,'authority_retry.mjs');
  const authority=join(dir,'continuation_authority.mjs');
  assert.equal(reviewedPowerShellPin(runner,{files:{}}),null);
  assert.throws(()=>reviewedPowerShellPin(runner,{files:{[authority]:pin}}),/reviewed-helper-required/);
  const source="throw Error('do not evaluate');\nexport const POWERSHELL_SHA='"+pin+"';\r\n";
  const review={files:{[helper]:sha256(source)}};
  writeFileSync(helper,source);
  assert.equal(reviewedPowerShellPin(runner,review),pin);
  writeFileSync(helper,source+source);
  assert.throws(()=>reviewedPowerShellPin(runner,review),/evidence-hash-changed/);
  assert.throws(()=>reviewedPowerShellPin(runner,{files:{[helper]:sha256(source+source)}}),/reviewed-pin-required/);
});

test('the hash, catalog, component link and process observation must agree',()=>{
  const value={active:pin,component:pin,sameComponent:true,signedOsCatalog:true,is64Bit:true,
    owner:{pid:101,created:'/Date(1234)/'}};
  verifyWindowsObservation(value,pin,101);
  for(const change of [{active:sha256('other')},{component:sha256('other')},{sameComponent:false},
    {signedOsCatalog:false},{is64Bit:false},{owner:{...value.owner,pid:102}},{owner:{pid:101,created:'unknown'}}]){
    assert.throws(()=>verifyWindowsObservation({...value,...change},pin,101),/windows-authority/);
  }
});
