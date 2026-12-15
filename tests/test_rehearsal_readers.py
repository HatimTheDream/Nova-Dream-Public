"""Exercise the standalone completion program with disposable evidence."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def host_source():
    # Compile the same concatenated, hash-bound program sent over the transport.
    script = """
    import { buildFullHostProgram } from './scripts/release-delivery-full-host.mjs';
    process.stdout.write(buildFullHostProgram('collect-completion-template.py', {values:{}}));
    """
    wrapper = subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=ROOT, timeout=30)
    payload = re.search(rb"b64decode\('([A-Za-z0-9+/=]+)'", wrapper).group(1)
    packet = json.loads(base64.b64decode(payload, validate=True))
    source = base64.b64decode(packet['source'], validate=True)
    if sha(source) != packet['sha256']:
        raise ValueError('Generated reader changed.')
    return compile(source, 'assembled-host-program', 'exec')


class RehearsalReaders(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = host_source()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.ns = {'__name__': 'offline_fixture'}
        exec(self.source, self.ns)
        # Keep real Linux file metadata and descriptor checks. Only the two
        # protected directory roots and ownership are mapped into the fixture.
        def mapped(path):
            return self.root / path[1:] if str(path).startswith('/var/lib/') else Path(path)

        def protected(path, directory=False, private=False):
            self.assertTrue(path.resolve(strict=True).is_relative_to(self.root))
            self.assertEqual(path.is_dir(), directory)
            self.assertTrue(private)

        self.ns.update(Path=mapped, protected=protected)
        if sys.platform != 'linux':
            # The production reader requires Linux O_NOATIME and O_NOFOLLOW.
            # Portable runs test the contracts without claiming descriptor QA.
            def portable_read(path, limit):
                protected(path, private=True)
                raw = path.read_bytes()
                self.assertTrue(0 < len(raw) <= limit)
                return {'sha256': sha(raw), 'bytes': len(raw)}, json.loads(raw, object_pairs_hook=self.ns['returned_unique'])
            self.ns['returned_file'] = portable_read
        self.output = mapped('/var/lib/nova-operator-rehearsals') / 'rehearsal-job'
        self.snapshot = mapped('/var/lib/nova-update-recovery') / 'operator-rehearsal-job'
        self.state = self.root / 'state'
        self.stage = self.root / 'stage'

    def put(self, path, value):
        if isinstance(path, str):
            path = self.output / path
        path.parent.mkdir(parents=True, exist_ok=True)
        raw = encode(value)
        path.write_bytes(raw)
        return sha(raw)

    def prepare(self, version):
        profile = dict(self.ns['RETAINED_PRIORS'][version], version=version)
        capture = profile['reader'] == 'capture'
        helpers = self.ns['RETAINED_CAPTURE_HELPERS']
        review = dict(format=1, kind='operator-rehearsal-review', leaseId='job', candidateId='base',
                      workspaceEpoch='epoch', novaVersion=version, agentVersion='2026.9.8', helperHashes=helpers,
                      sameSchemaQualification=self.ns['SAME_SCHEMA'])
        digest = self.put(self.stage / 'operator-review.json', review)
        self.values = dict(leaseId='job', candidateId='base', workspaceEpoch='epoch', stage=str(self.stage),
                           files={'operator-review.json': digest}, startupProfile=profile, stateDirectory=str(self.state),
                           stageResult=dict(helperHashes=helpers, reviewSha256=digest))
        self.detail = dict(reviewSha256=digest, startupCapacityBudgets=[], snapshotManifestSha256='c'*64)
        for n in (1, 2, 3):
            def record(role, data):
                return self.put(f'startup-{n}-{role}.json', data)
            budget = dict(attempt=n, free=100+n)
            capacity = record('capacity', budget)
            self.detail['startupCapacityBudgets'].append(dict(budget, receiptSha256=capacity))
            common = dict(format=1, jobId='job', attempt=n)
            started = dict(common, candidateId='base', epoch='epoch', service='test',
                           agentVersion='2026.9.8', notBeforeTicks=2, startedAtSeconds=3)
            invocation = str(n)*32
            proc = dict(pid=100+n, startTicks=5)
            fork = dict(common, invocationId=invocation, process=proc, observedAtSeconds=4,
                        startedReceiptSha256=record('started', started))
            process = dict(started, processBinding=dict(invocationId=invocation, process=proc),
                           process=proc, bindingReceiptSha256=record('fork-observed', fork))
            ready = dict(process, readyAtSeconds=5, processReceiptSha256=record('process', process))
            ready_sha = record('ready', ready)
            if n < 3:
                record('closed', dict(ready, readyReceiptSha256=ready_sha, owningServiceFullyStopped=True, closedAtSeconds=6))
            if capture:
                before = dict(started)
                if n == 3:
                    before['deferredBefore'] = dict(predecessor={
                        'path': str(self.output/'startup-2-capture-closed.json'), 'sha256': self.closed[2]})
                before_sha = record('capture-before', before)
                if n < 3:
                    writer = dict(owner=['job', 'base', n], epoch='epoch')
                    marked = dict(writer, writerSha256=record('capture-writer', writer))
                    if n == 1:
                        self.closed = {}
                    self.closed[n] = record('capture-closed', dict(started, beforeSha256=before_sha, deferredCapture=marked))
        if capture:
            held = self.put('held-prior-native-capture.json', dict(owner=['job', 'base', 0], epoch='epoch'))
            source = dict(leaseId='job', candidateId='base', epoch='epoch', output=str(self.output),
                          returnedRoot='restored', originalSource={'path': str(self.output/'held-prior-native-capture.json'), 'sha256': held})
            path = self.state/'operator-maintenance/job/native-capture-source.json'
            self.detail['nativeCaptureSourceSha256'] = self.put(path, source)
            self.put('returned-original-capture.json', dict(leaseId='job', candidateId='base', workspaceEpoch='epoch',
                     snapshotManifestSha256='c'*64, returnedPhysicalRoot='restored', heldSourceSha256=held,
                     trialCaptureSha256=self.closed[1]))
        else:
            source = self.snapshot / 'workspace'
            source.mkdir(parents=True)
            info = source.lstat()
            config = Path('openclaw-runtime/openclaw.json')
            self.manifest = {str(config): dict(kind='file', size=7, sha256='a'*64)}
            for digit in ('1', '2'):
                token = '-'.join(digit*size for size in (8, 4, 4, 4, 12))
                role = str(config.parent / 'state/tmp/plugin-captures') + '/' + token + '/owner.sqlite'
                self.manifest[role] = dict(kind='file', size=4096, sha256=self.ns['RETIRED_OWNER'])
            self.owner = role
            self.prior = dict(format=1, kind='same-schema-closed-prior-source', sourceClosed=True,
                              candidateId='base', workspaceEpoch='epoch', sourceRoot=str(source),
                              sourceIdentity=[info.st_dev, info.st_ino],
                              configuration=dict(path=str(source / config), bytes=7, sha256='a'*64))
            self.save_manifest()

    def save_manifest(self):
        digest = self.put(self.snapshot/'snapshot-manifest.json', self.manifest)
        self.detail['snapshotManifestSha256'] = self.prior['manifestSha256'] = digest
        self.put('same-schema-prior-source.json', self.prior)

    def read(self):
        return self.ns['read_retained_startups'](self.output, self.values, self.detail)

    def test_captured_chain_and_missing_writer(self):
        self.prepare('2.28.39')
        self.assertEqual(len(self.read()), 24)
        (self.output/'startup-2-capture-writer.json').unlink()
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            self.read()

    def test_custody_is_required_even_with_every_role(self):
        self.prepare('2.28.39')
        self.put('held-prior-native-capture.json', {'owner': ['other', 'base', 0], 'epoch': 'epoch'})
        with self.assertRaisesRegex(ValueError, 'authority'):
            self.read()

    def test_ordinary_complete_then_missing_extra_and_partial(self):
        self.prepare('2.29.0')
        self.assertEqual(len(self.read()), 17)
        for role in ('startup-1-capture-before.json', 'startup-3-closed.json', 'startup-2-log-retention.json'):
            self.put(role, {})
            with self.assertRaisesRegex(ValueError, 'membership'):
                self.read()
            (self.output / role).unlink()
        (self.output/'startup-3-process.json').unlink()
        with self.assertRaisesRegex(ValueError, 'membership'):
            self.read()

    def test_prior_review_and_build_cannot_be_switched_to_fit_directory(self):
        self.prepare('2.36.4')
        self.assertEqual(len(self.read()), 17)
        self.values['startupProfile']['build'] = '1.0.424'
        with self.assertRaisesRegex(ValueError, 'Unknown'):
            self.read()
        self.values['startupProfile']['version'] = '2.29.0'
        with self.assertRaisesRegex(ValueError, 'prior review'):
            self.read()

    def test_partial_custody_never_falls_back(self):
        self.prepare('2.28.50')
        self.assertEqual(len(self.read()), 17)
        self.put('held-prior-native-capture.json', {})
        with self.assertRaisesRegex(ValueError, 'Capture-bearing'):
            self.read()

    def test_two_retired_owners_and_no_sidecars(self):
        self.prepare('2.36.4')
        self.manifest[self.owner + '-wal'] = self.manifest[self.owner]
        self.save_manifest()
        with self.assertRaisesRegex(ValueError, 'sidecar'):
            self.read()
        del self.manifest[self.owner + '-wal']
        del self.manifest[self.owner]
        self.save_manifest()
        with self.assertRaisesRegex(ValueError, 'two retired'):
            self.read()

    def test_process_and_capacity_references_must_survive(self):
        self.prepare('2.36.4')
        self.detail['startupCapacityBudgets'][0]['free'] -= 1
        with self.assertRaisesRegex(ValueError, 'capacity'):
            self.read()
        self.detail['startupCapacityBudgets'][0]['free'] += 1
        path = self.output/'startup-3-process.json'
        self.put(path, dict(json.loads(path.read_bytes()), bindingReceiptSha256='0'*64))
        with self.assertRaisesRegex(ValueError, 'lineage'):
            self.read()


if __name__ == '__main__':
    unittest.main()
