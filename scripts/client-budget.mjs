import assert from 'node:assert/strict';

// Keep the original 180 KB startup ceiling and 80 KB per deferred chunk.
// 0.32 restores DC's virtualized transcript and the connected Assistant controls.
// Assistant now loads on demand: measured startup falls from 139,803 to 127,157
// gzip bytes, while the full client grows to 417,523 bytes. Bound that added
// capability at 430 KB; startup and individual deferred-chunk limits stay fixed.
// See docs/edition-3/38-ASSISTANT-UI-REVIEW.md for the measured tradeoff.
// 0.37 adds retained Project sources and captured-source inspection: measured
// total 432,762 (+3,071, 0.7%). Project editing stays lazy-loaded. Allow 435 KB
// total while preserving both startup and per-chunk ceilings; see milestone 49.
// 0.40 adds an on-demand memory editor and scoped, captured-memory views.
// Measured total 437,076 (+3,071, 0.71%); editor chunk 2,490 gzip bytes.
// Bound total at 440 KB; startup and per-chunk limits remain unchanged.
// 0.42 adds browser-owned dictation, retained native Goal controls, and real plan
// progress. Measured total 441,175 (+3,448 over 0.41, 0.79%); startup remains
// 130,509 and every deferred chunk stays under 80 KB. Bound this tranche at 445 KB.
// 0.47.3 restores message image display and bounded, account-scoped loading.
// Measured total 445,211 (+836, 0.19%). Keep startup/chunk limits; cap total at 446 KB.
// 0.48 adds bounded startup mail warming and complete-message reveal (+493 bytes
// in the first coherent build). Retain startup/chunk limits; cap total at447 KB.
// 0.48.2 adds visible-opening read updates and saved response recovery.
// Measured 447,242 bytes; retain startup/chunk ceilings and bound total at 448 KB.
// 0.48.6 restores automatic Calendar sync and individual source visibility.
// Measured total 448,550 (+937, 0.21%); retain startup/chunk ceilings; cap at 449 KB.
// 0.49 adds task batch recovery/undo, Trash, full history and search.
// After removing Focus: 453,322 total (+4,772, 1.06%). Tasks loads on demand.
// Bound the tranche at 455 KB; retain the startup and deferred-chunk ceilings.
// 0.50 connects Tasks and Calendar recurrence through shared projections.
// Measured 456,353 total (+3,420, 0.75%); retain startup/chunk limits.
// 0.52 adds shared, on-demand Assistant suggestions and event subtask details.
// Measured 461,136 total (+3,234, 0.71%); retain startup/chunk limits.
// 0.52.3 replaces the Tasks filter form with checked pickers and active labels.
// Measured total 462,570 (+1,115, 0.24%); bound total at463 KB.
// The shared disclosure preserves keyboard focus; startup/chunk limits stay fixed.
// 0.53 adds the on-demand Contacts directory, duplicate review and Inbox discovery.
// First coherent build: 472,493 total (+9,605, 2.08%); preserve startup/chunk ceilings.
// Bound this capability tranche at 475 KB.
// 0.55 adds lazy CRM profiles, organization pages, pipeline and provider sync review.
// First measured total 481,732 bytes (+7,535); retain startup and chunk ceilings.
// 0.57 adds separate Assistant spaces and a real tool-observation panel.
// First measured total 485,617 (+1,900); keep startup/chunk ceilings, cap total at 488 KB.
// 0.57.2 adds verified file previews and compact space-specific context summaries.
// Measured total 489,978 (+2,445, 0.50%); keep startup/chunk ceilings; cap at492 KB.
// 0.57.3 adds retained workspace tabs and compact summary/menu navigation.
// Measured total 492,342 (+1,699, 0.35%); bound total at493 KB.
// Keep startup and per-deferred-chunk limits unchanged.
// 0.58 completes the modular pixel Agents creator, shared animation renderer,
// furnished headquarters and native work/review profiles. Measured total 515,236
// gzip bytes; bound this capability tranche at 520 KB. Character rendering and
// agent editing remain deferred; startup (180 KB) and chunk (80 KB) limits hold.
// 0.59.1 replaces the long hub with a balanced central campus and shared paths.
// Measured total 520,759 (+786 over 0.59.0, 0.15%). Cap total at 522 KB;
// startup and individual deferred-chunk ceilings remain unchanged.
// 0.60 completes the lazy Content writing, agent proposal, review, version and
// library workspace. First coherent measurement: 533,678 total gzip bytes
// (+12,919 over 0.59.1, 2.48%); startup 129,595. Bound this tranche at 537 KB.
// Startup and per-deferred-chunk ceilings remain unchanged.
// 0.61 adds the deferred Profile/quest editor and full-ledger progression.
// Measured 541,904 total gzip bytes (+7,858, 1.47% over delivered 0.60).
// Bound total at 544 KB; startup and per-chunk ceilings remain unchanged.
// 0.62 adds deferred encrypted backup and recovery review controls.
// Measured total 545,394 (+3,476 over delivered 0.61); preserve startup/chunk ceilings.
// 0.64 adds deferred import review and local predecessor-backup decryption.
// Measured total 549,182 (+2,398 over 0.63.7, 0.44%). Keep startup/chunk limits.
// 0.68 adds deferred Profile disclosure for verified imported XP. Measured total
// 551,284 (+380 over 0.67, 0.07%). Keep startup and per-chunk limits; cap at552 KB.
// 0.70 adds parent-task selection and navigation with retained draft protection.
// Measured total 552,047 (+732 bytes, 0.13%); startup and chunk limits stay fixed.
// 0.73 adds reviewed recovery reconnection and labelled saved transcripts.
// Measured 554,294 total (+1,307 / 0.24%); startup and chunk ceilings stay fixed.
// 0.74 adds the deferred saved-transcript continuation dialog. Bound this
// tranche at 558 KB; startup and individual deferred chunk ceilings stay fixed.
// 0.75 adds accessible retained Settings categories and defers account setup.
// Measured total 559,178 (+2,002 / 0.36%); startup falls after lazy Settings.
// Bound the tranche at 560 KB; startup and per-chunk ceilings stay fixed.
// 1.1 conditional reads and bounded idle polling add 579 gzip bytes (0.10%)
// to eliminate repeated full state transfers. Measured total 560,373 bytes.
// Bound this addition at 561 KB; startup and deferred-chunk ceilings stay fixed.
// 1.1.2 adds authenticated upload pieces after the real Vercel body-limit failure.
// Measured total 561,046 (+696 gzip bytes / 0.12%); keep startup/chunk ceilings.
// 1.2 adds deferred installation, verified downloads and desktop-link controls.
// Measured 565,093 gzip bytes (+4,047); retain startup and individual chunk limits.
// 1.4 adds provider allowance and seven-day activity in a lazy Settings panel.
// Measured total 567,671 gzip bytes; cap at 569 KB. Startup/chunk limits hold.
// 1.5 adds lazy GitHub preparation/publication, team workflows and host-browser
// panels. First coherent total: 577,770 (+10,099 / 1.78%). Bound the tranche
// at 580 KB; preserve the 180 KB startup and 80 KB deferred-chunk ceilings.
// 1.5.8 adds measured UTF-8 transfer and Inbox preparation progress. Final total:
// 580,118 (+927 / 0.16% over 1.5.7). Bound this addition at
// 581 KB; the 180 KB startup and 80 KB deferred-chunk ceilings remain unchanged.
// 1.5.10 warms existing modules, first views and art before entry. Preview total
// 582,093 (+1,585 / 0.27% over 1.5.9). Bound at 583 KB while retaining
// entry/chunk ceilings. Runtime preloading now intentionally fetches deferred JS.
// 1.5.11 adds device-local startup timing estimates (+1,122 gzip bytes, 0.19%).
// Bound total at 584 KB; startup and individual chunk ceilings remain unchanged.
// 1.5.13 corrects team defaults, Home deadline states and Inbox preview text.
// Measured total 585,326 (+2,121 gzip bytes, 0.36% over 1.5.12).
// Bound total at 586 KB; startup and individual chunk ceilings stay fixed.
// 1.6 adds paginated complete team handoffs and retained failed-attempt recovery.
// Measured 587,658 total (+2,332 / 0.40% over 1.5.13); cap at589 KB.
// Startup and deferred-chunk ceilings remain unchanged.
// 1.8 adds independent widgets, deferred gallery/editor, weather, calendar and
// animated reordering. Measured 608,023 total (+19,172 / 3.26% over 1.7.1),
// startup 142,806 and largest deferred chunk below 72 KB. Bound total at610 KB;
// preserve the 180 KB startup and 80 KB individual deferred-chunk ceilings.
// 1.8.6 retains uncertain Assistant requests and validates fresh work inputs.
// Shared field predicates avoid bundling whole server schemas. Measured total
// 610,339 gzip bytes (+765 / 0.13% over 1.8.5); bound at 611 KB.
// Startup and individual deferred-chunk ceilings remain unchanged.
// 1.8.10 adds microphone/playback RMS metering, lifecycle cleanup and voice cues.
// Measured total 611,878 gzip bytes (+1,523 / 0.25% over 1.8.9); bound at612 KB.
// Startup and individual deferred-chunk ceilings remain unchanged.
// 1.8.12 retains uncertain speech and ordered captions across asynchronous saves.
// Measured total 612,631 gzip bytes (+684 / 0.11% over 1.8.11); cap at613 KB.
// Startup and individual deferred-chunk ceilings remain unchanged.
// 1.9 adds per-account usage/routing controls and same-chat archive recovery.
// Measured 616,466 total (+3,850 / 0.63% over 1.8.13); cap at 618 KB.
// Startup and individual deferred-chunk ceilings remain unchanged.
// 1.9.4 adds fresh draft-retention guards, explicit team readiness and keyboard
// navigation recovery. Measured total 618,499 (+1,117 / 0.18% over 1.9.3).
// Bound this reliability slice at 619 KB; keep startup and chunk ceilings.
// 1.9.7 adds work grouping, elapsed status, shared action details and compact
// queue/request controls. Final total: 626,186 gzip bytes; the measured repair added 427 bytes
// for the retry receipt and reading-position repair. Bound this slice at 627 KB;
// startup and individual deferred-chunk ceilings remain unchanged.
// 1.9.14 adds recoverable project organization and compact Inbox/Calendar controls.
// First coherent build: 629,040 total (+2,363 / 0.38% over 1.9.13).
// Bound this slice at 630 KB; startup and individual deferred-chunk ceilings hold.
// 1.10 adds saved Plan review, task-aware Auto, configured read-aloud playback,
// and direct image actions. Measured 635,286 total gzip bytes (+6,246 / 0.99%
// over the 1.9.14 measurement above); startup 147,963 and largest deferred
// chunk 76,337. Bound at 637 KB; retain startup and per-chunk ceilings.
// 1.10.3 adds inline plan documents, optional read-only plan tabs and retained
// decision recovery. First coherent measurement: 637,655 total gzip bytes
// (+1,835 / 0.29% over 1.10.2); startup 147,989. Bound total at 638 KB;
// retain the 180 KB startup and 80 KB individual deferred-chunk ceilings.
// 1.10.6 adds scoped question history and compact answer receipts. Measured
// 638,957 total gzip bytes (+1,216 / 0.19% over 1.10.5). Bound at 640 KB;
// retain the 180 KB startup and 80 KB individual deferred-chunk ceilings.
// 1.10.9 repairs dictation connection, cancellation, retries and transcript order.
// Measured total 640,060 (+940 / 0.15% over 1.10.8); bound at 641 KB while
// preserving the startup and individual deferred-chunk ceilings.
// 1.11.0 adds observed image progress, compact guidance and a deferred Research
// reader, deferred generated outputs and Office file recognition. Measured 642,937 total gzip bytes
// (+2,635 / 0.41% over 1.10.10). Bound total at 643 KB; keep startup and
// individual deferred-chunk ceilings unchanged. Office parsing stays server-side.
// 1.12.4 adds saved typography choices and a task-aware Research estimate.
// Measured total 652,683 gzip bytes; the estimate replaces fixed milestone fill.
// Bound this slice at653 KB, retaining the startup and deferred-chunk ceilings.
// 1.12.10 projects live dictation into retained drafts and clarifies provider
// sign-in failures. Measured total654,547 (+1,572 / 0.24% over1.12.9).
// Browser dictation loads on demand; startup148,905 and largest deferred78,209
// preserve the existing startup/chunk ceilings. Bound this slice at655 KB.
// 1.13 adds deferred Software Update with retained requests and observed stages.
// Measured total658,061 (+3,304 / 0.50% over1.12.11), startup148,923 (+58).
// Its own chunk is3,101 gzip bytes; bound total at660KB and retain startup/chunk limits.
// 2.6 adds Library/Ideas/Feed, compact Headquarters and the20-choice creator.
// Measured total685,358 (+26,252 /3.98% over accepted2.5), startup176,474,
// largest deferred79,719. Existing Zod/Markdown/icon assets are byte-identical;
// growth is approved UI/artwork, with no new heavy dependency or duplicate art.
// Bound this capability tranche at690KB; startup/chunk ceilings remain fixed.
// 2.8 adds durable task/work links and paged team history without dependencies.
// Measured total690810 (+940 /0.14% over2.7.13), startup179871 and largest
// deferred79901. Bound the capability tranche at692KB; retain startup/chunk limits.
// 2.9 adds atomic Library capture, organization and scoped Undo without dependencies.
// Home uses the existing preloaded module registry; unused Library/Search request
// validators can be removed from browser imports without changing their expressions.
// Measured total705605 (+14795 /2.14% over the recorded2.8 measurement), startup158868
// and largest deferred79925. Bound this tranche at707KB (1395 bytes headroom);
// keep the180KB startup and80KB individual deferred-chunk ceilings unchanged.
// The prepared 3.0 capability tranche through 2.26 adds Group messaging,
// retained writing/recovery, Content tools, and the personal Feed/Ideas workflows.
// Independently reviewed measurements: private 884486/public 884428 total gzip
// bytes, up 178881 (25.35%) from the recorded 2.9 baseline 705605. The retained
// module profile found no duplicate modules; growth is application capability.
// Bound this tranche at 890 KB (5514 bytes minimum measured headroom). Startup
// 172458/172461 and largest deferred 72579/72578 retain the 180 KB/80 KB ceilings.
// This aggregate policy revision does not certify runtime/browser acceptance;
// subsequent source changes must pass fresh measurement with the same limits.
// The reviewed Feed interpretation and saved-view tranche measures 903968 total
// gzip bytes. Bound this completed integration at 905 KB while keeping startup
// and individual deferred limits unchanged; this does not qualify native startup.
// The security dependency update measured 917635 total gzip bytes versus
// 904304 for the preceding 2.28.6 dependency closure. Removing unused schema
// construction reduced the patched total to 910323; its 905000-byte failure
// remains recorded. Explicitly bound this patched closure at 912000 bytes.
// Startup (180000) and each deferred chunk (80000) keep their existing limits.
// This policy adjustment does not qualify startup, runtime or browser behavior.
// Assistant result paging and inline PDF reading add 2,838 gzip bytes to the
// accepted 911,110-byte client. The PDF reader is deferred. This build uses
// 179,916 bytes at startup and 72,825 in its largest deferred chunk.
// Connected Library assignments, review and Content handoff add 15,120 gzip bytes
// to the 913,948-byte 2.29.0 client. Both builds measured 929,068 total, with
// 179,979 at startup and 72,825 in the largest deferred chunk. The source picker
// is shared. The preparation editor and result panels load with their workspace.
// 4.1 adds team, character, planning and connection controls. The full client
// measured 1,021,742 gzip bytes versus 926,540 in 2.36.5. Defer the search
// panel and feature icons. Startup falls from 178,882 to 178,441, and the
// largest deferred chunk is 76,345. Keep the startup and per-chunk limits.
// Count all emitted JS, including optional views, against the new total.
export const clientLimits = { startup: 180000, total: 1025000, deferredChunk: 80000 };

export function measureClient(manifest, bytesByFile, limits = clientLimits) {
  const entries = Object.keys(manifest).filter(key => manifest[key].isEntry);
  assert.ok(entries.length, 'Build manifest has no entry');
  const seen = new Set(), startupFiles = new Set();
  function visit(key) {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    assert.ok(chunk, `Missing static import in build manifest: ${key}`);
    if (chunk.file.endsWith('.js')) {
      assert.ok(bytesByFile.has(chunk.file), `Missing entry/import bytes: ${chunk.file}`);
      startupFiles.add(chunk.file);
    }
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  entries.forEach(visit);
  const startup = [...startupFiles].reduce((sum, file) => sum + bytesByFile.get(file), 0);
  const total = [...bytesByFile.values()].reduce((sum, size) => sum + size, 0);
  const deferred = [...bytesByFile].filter(([file]) => !startupFiles.has(file));
  assert.ok(startup < limits.startup, `Startup JS exceeds ${limits.startup} gzip bytes: ${startup}`);
  assert.ok(total < limits.total, `Total JS exceeds ${limits.total} gzip bytes: ${total}`);
  for (const [file, bytes] of deferred) assert.ok(bytes < limits.deferredChunk, `Deferred JS exceeds ${limits.deferredChunk} gzip bytes: ${file} (${bytes})`);
  return { startupGzipBytes: startup, totalGzipBytes: total, startupFiles: [...startupFiles].sort(), deferredChunks: Object.fromEntries(deferred), limits };
}
