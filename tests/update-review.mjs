// Standalone local check. Does not load a profile, open a controller, create a
// schedule, sign anything, start maintenance or produce delivery evidence.
import { pathToFileURL } from 'node:url';
import { retainedSourceReport } from './retained-transitions.mjs';
import { assessWindow, exampleWindow } from './update-window.mjs';

export function sourceAdvice(gaps) {
  const steps = new Set();
  for (const gap of gaps) {
    if (/unrecorded version|expects build|predecessor|disagree/i.test(gap)) steps.add('Reconcile the accepted service, build mapping and proposed target in both copies.');
    if (/browser target|browser policy/i.test(gap)) steps.add('Check the exact browser evidence for this predecessor and target, including retained drafts after reload.');
    if (/startup (case|mismatch|source|producer|target)|python case/i.test(gap)) steps.add('Qualify the exact retained startup sources against settled startup, restart and negative cases before registration.');
    if (/worker|helper/i.test(gap)) steps.add('Compare checkout bytes, Git attributes and the named consumer digest before further preparation.');
  }
  if (gaps.length && !steps.size) steps.add('Investigate the reported source mismatch before further preparation.');
  return [...steps];
}

export function localReview(source, timing, input) {
  const next = timing.decision === 'reconcile' ? 'reconcile-original'
    : source.gaps.length ? 'resolve-source-gaps'
    : timing.decision === 'recheck' ? 'recheck-before-maintenance'
    : timing.decision === 'consider-one-deferral' ? 'review-one-occurrence' : 'wait-for-new-evidence';
  return {scope:'Local planning only', authority:'none', next, source, actions:sourceAdvice(source.gaps), input, timing};
}

async function fromPipe() {
  if (process.stdin.isTTY) throw Error('Use a pipe');
  const parts = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 131072) throw Error('Observation too large');
    parts.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [version,buildVersion,mode,...extra] = process.argv.slice(2);
  if (extra.length || ![version,buildVersion].every(v=>typeof v==='string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)) ||
    !['call','briefing','flexible','uncertain','unqualified','--stdin'].includes(mode)) {
    console.error('Usage: node tests/update-review.mjs PRIOR_VERSION PRIOR_BUILD call|briefing|flexible|uncertain|unqualified|--stdin');
    process.exitCode = 2;
  } else {
    try {
      const data = mode === '--stdin' ? await fromPipe() : undefined;
      const source = retainedSourceReport({version,buildVersion});
      const now = mode === '--stdin' ? Math.floor(Date.now()/1000) : 1800000000;
      const timing = assessWindow(mode === '--stdin' ? data : exampleWindow(mode,now),now);
      const input = mode === '--stdin' ? 'user-supplied observation' : 'fictional example · '+mode;
      const report = localReview(source,timing,input);
      console.log(JSON.stringify(report,null,2));
      if (report.next !== 'recheck-before-maintenance') process.exitCode = 1;
    } catch {
      console.error('The local review could not be completed. Check the input and run the source diagnostic separately.');
      process.exitCode = 1;
    }
  }
}
