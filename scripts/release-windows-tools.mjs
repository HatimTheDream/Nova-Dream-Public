/** Early Windows servicing check for a reviewed, hash-pinned authority helper.
 * It never evaluates private runner code or changes the configured pin. */
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {readEvidenceFile} from './release-plan.mjs';

const need=(condition,reason)=>{if(!condition)throw Error(reason);};

export function reviewedPowerShellPin(runner,review) {
  const helper=join(dirname(runner.path),'authority_retry.mjs');
  const required=join(dirname(runner.path),'continuation_authority.mjs');
  const files=Object.entries(review.files);
  const samePath=(a,b)=>process.platform==='win32'
    ? resolve(a).toLowerCase()===resolve(b).toLowerCase() : resolve(a)===resolve(b);
  const rows=files.filter(([name])=>samePath(name,helper));
  if(!rows.length && !files.some(([name])=>samePath(name,required)))return null;
  need(rows.length===1,'windows-authority-reviewed-helper-required');
  const [path,sha256]=rows[0];
  const source=readEvidenceFile({path,sha256},{maximum:1024**2}).toString('utf8');
  const pins=[...source.matchAll(/^export const POWERSHELL_SHA='([a-f0-9]{64})';\r?$/gm)];
  need(pins.length===1,'windows-authority-reviewed-pin-required');
  return pins[0][1];
}

export function verifyWindowsObservation(observed,pin,pid) {
  need(typeof pin==='string'&&/^[a-f0-9]{64}$/.test(pin)
    &&observed.active===pin&&observed.component===pin&&observed.sameComponent===true,
    'windows-authority-component-changed');
  need(observed.signedOsCatalog===true&&observed.is64Bit===true,'windows-authority-signature-required');
  need(observed.owner?.pid===pid&&typeof observed.owner.created==='string'&&/^\/Date\([0-9]+\)\/$/.test(observed.owner.created),
    'windows-authority-process-query-failed');
}

export function checkReviewedWindowsTools(runner,review) {
  if(process.platform!=='win32')return {checked:false,reason:'non-windows'};
  const pin=reviewedPowerShellPin(runner,review);
  if(!pin)return {checked:false,reason:'no-pinned-authority'};
  const system=process.env.SystemRoot||'C:/Windows';
  const path=resolve(realpathSync(join(system,'System32/WindowsPowerShell/v1.0/powershell.exe')));
  const checkBytes=()=>readEvidenceFile({path,sha256:pin},{maximum:32*1024**2});
  checkBytes();
  let observed;
  try {
    const output=execFileSync(path,['-NoProfile','-NonInteractive','-Command',probe],{
      encoding:'utf8',timeout:30000,windowsHide:true,shell:false,maxBuffer:65536,
      stdio:['ignore','pipe','pipe'],env:{...process.env,PSModulePath:join(dirname(path),'Modules'),NOVA_CHECK_PID:String(process.pid)},
    });
    observed=JSON.parse(output);
  } catch {throw Error('windows-authority-component-probe-failed');}
  checkBytes();
  verifyWindowsObservation(observed,pin,process.pid);
  return {checked:true,sha256:pin};
}

// Only query our own process. The start time has the same Windows PowerShell
// JSON representation used by the existing continuation owner check.
const probe=String.raw`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$exe = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$links = @(& "$env:SystemRoot\System32\fsutil.exe" hardlink list $exe)
if ($LASTEXITCODE -ne 0) { throw 'component-links-unavailable' }
$root = [IO.Path]::GetPathRoot($exe)
$store = Join-Path $env:SystemRoot 'WinSxS'
$matchesInStore = @($links | ForEach-Object { Join-Path $root $_ } | Where-Object {
  [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($_)) -eq $store -and
  [IO.Path]::GetFileName($_) -eq 'powershell.exe' -and
  [IO.Path]::GetFileName([IO.Path]::GetDirectoryName($_)) -match '^amd64_microsoft-windows-powershell-exe_31bf3856ad364e35_[0-9.]+_none_[0-9a-f]+$'
})
if ($matchesInStore.Count -ne 1) { throw 'component-identity-ambiguous' }
$binary = $matchesInStore[0]
$valid = $true
foreach ($file in @($exe,$binary)) {
  $sig = Get-AuthenticodeSignature -LiteralPath $file
  $valid = $valid -and $sig.Status.ToString() -eq 'Valid' -and $sig.SignatureType.ToString() -eq 'Catalog' -and $sig.IsOSBinary -eq $true -and $sig.SignerCertificate.Subject -like 'CN=Microsoft Windows, O=Microsoft Corporation,*'
}
$who = [int]$env:NOVA_CHECK_PID
$p = Get-CimInstance Win32_Process -Filter "ProcessId = $who"
@{active=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
  component=(Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash.ToLowerInvariant()
  sameComponent=($links.Count -eq 2 -and $links -contains $exe.Substring($root.Length-1))
  signedOsCatalog=$valid
  is64Bit=[Environment]::Is64BitProcess
  owner=@{pid=[int]$p.ProcessId;created=$p.CreationDate}
} | ConvertTo-Json -Compress -Depth 3
`;
