# Check A Local Upgrade Before Delivery

Use this focused check while developing a same-schema update. It answers whether two **committed local sources** can open the same disposable workspace, protect waiting work and recover from a broken selection. It can catch an incompatibility before planning a hosted maintenance window.

## Run The Check

Use the application root with its existing dependencies, a supported Node runtime, Git, Playwright resolvable by Node and a local Chromium browser executable. Use a clean process without service, runtime, credential or account configuration. Set `TEMP`, `TMP` and, on Unix, `TMPDIR` to an existing, short, private scratch directory. The process needs to create a temporary directory link to the installed dependencies. The target must provide the reviewable Planner role endpoint. Never pass a real workspace or a browser profile.

Use only trusted local revisions. Pick the exact predecessor commit in this repository. The target is the Git commit at `HEAD` when the check starts. The check reads commits directly, so uncommitted edits do not appear in either source. Run each independent edition separately.

```powershell
$env:NOVA_LOCAL_PRIOR_COMMIT = '<full 40-character local predecessor commit>'
$env:NOVA_LOCAL_BROWSER = '<absolute path to a local Chromium executable>'
node --import tsx --test --test-concurrency=1 tests/local-retained-upgrade.integration.mjs
```

The check stages a small subset of committed files, verifies their Git blob identities and compares the dependency locks after excluding version labels. It builds both clients under scratch and loads each service from the corresponding staged source. Vite uses the dependency link’s temporary name while building so a checkout name cannot escape into font references. The test rejects manifest sources outside the staging layout and hashes every emitted file, including the unchanged manifest bytes. Different dependencies, a different storage schema or an unrecognized source layout require a separate compatibility assessment. The code never installs dependencies, contacts a Git server or packages an application.

## What Passing Means

1. Start the real workspace host on loopback with synthetic records, history, an attachment, a server draft, an unresolved request and an empty native configuration. Enter a separate unsent quick task in a private browser.
2. Shut down the previous service and preserve an independent copy of every stopped workspace file. Start the target on the same origin. Compare the complete portable export and encrypted attachment and key digests after a task timer tick. Require the old client to be refused, exact retries to reconcile, and stale or conflicting writes to fail.
3. Run the existing two-page browser transition checks. Verify old and new document identities, reload the old tab, recover the exact unsent task and exercise keyboard search and focus. Match the retained planner on the target. Restart the service again and verify the draft, role, receipts and saved records.
4. Have the target read an encrypted backup created by the prior code. Reject damaged ciphertext and invalid attachment contents. Inspect and restore through the service into a separate copy. Check the new key, new workspace identity, expected changes to security records and refusal of the previous session.
5. Stop the service and temporarily withhold only the separate recovered copy’s test key. Confirm that startup reports the failure and reopens the intact original with its saved work, original session and backup receipts. Return the test key.
6. Withhold the marker on the preserved copy to simulate an unrecognized workspace. Require a failed target startup with every retained byte intact. Put the marker back, open that separate copy under the prior service and check replay, client fencing and the original records. Close every test owner.

Successful scratch data is removed after cleanup. A failure reports the scratch name and completed steps. Keep failed evidence private. Inspect the cause before running a corrected check. Never use this as a reason to repeat a live installation.

## When A Result Expires

The final diagnostic records the exact commits, versions, input and client digests, verifier digest, browser and tool versions and completed stages. Keep it with the private log outside public source. A change to either application's inputs, dependencies, generated client, browser/runtime, verifier or scenario requires a fresh check of the affected pair. A new commit needs its own identity even if the UI looks identical. Preserve past results for comparison.

The test has **no release authority**. It runs the local portable path with a fresh browser, synthetic identities and no OpenClaw account. It cannot establish native runtime startup, an existing owner’s account health, Linux isolation, a live provider response, rollback of a signed release or unattended installation. Continue to check the independent release registrations with `node tests/retained-transitions.mjs PRIOR_VERSION PRIOR_BUILD`. Any reported gap remains open until the actual target, predecessor, browser evidence, reviewed producers and native startup and recovery checks qualify through the maintained release process.
