"""Offline equivalence and refusal tests for one inspection of two replicas."""
import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('startup_inventory', ROOT / 'scripts/release-startup-inventory.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
measure = module.measure_startup_replicas
sys.path.insert(0, str(ROOT / 'deploy/update-runner'))
import recovery


def reference(reader, roots):
    manifests = {str(root): reader(recovery, root)[0] for root in roots.values()}
    budgets = {}
    for role, root in roots.items():
        layout = {}
        _, inodes = reader(recovery, root, allocation=layout)
        budgets[role] = {'device': layout['device'], 'copyBytes': recovery.independent_copy_bytes(inodes, layout)}
    return manifests, budgets


class StartupInventoryTest(unittest.TestCase):
    def setUp(self):
        self.roots = {'workspace': 'fixture-workspace', 'home': 'fixture-home'}

    def test_fresh_view_and_allocation_per_root_per_observation(self):
        contexts = []
        version = 1

        def read(source, root, *, allocation):
            self.assertIs(source, recovery)
            self.assertEqual(allocation, {})
            contexts.append((root, allocation))
            allocation.update(device=1, directoryCopyBytes=4096, symlinkCopyBytes=0)
            return {'.': {'version': version}}, {}

        first = measure(recovery, read, self.roots)
        version += 1
        second = measure(recovery, read, self.roots)
        self.assertNotEqual(first[0], second[0])
        self.assertEqual(first[1], second[1])
        self.assertEqual([root for root, _ in contexts], list(self.roots.values()) * 2)
        self.assertEqual(len(set(id(layout) for _, layout in contexts)), 4)

    def test_refuses_aliases_split_devices_and_failed_or_incomplete_measurements(self):
        def reader(source, root, *, allocation):
            allocation.update(device=root, directoryCopyBytes=4096, symlinkCopyBytes=0)
            return {}, {}

        with self.assertRaisesRegex(RuntimeError, 'distinct-startup'):
            measure(recovery, reader, dict.fromkeys(self.roots, 'same'))
        with self.assertRaisesRegex(RuntimeError, 'separate-home'):
            measure(recovery, reader, self.roots)
        with self.assertRaises(KeyError):
            measure(recovery, lambda *a, **kw: ({}, {}), self.roots)
        with self.assertRaisesRegex(RuntimeError, 'changed'):
            measure(recovery, self.changed, self.roots)

    def test_source_manifest_equality_also_produces_copy_budget(self):
        sources = {role: 'original-' + role for role in self.roots}
        rows = []
        closed = []
        generation = 1

        def read(source, root, *, allocation=None):
            rows.append((root, allocation is not None))
            if allocation is not None:
                self.assertFalse(allocation)
                allocation.update(device=1, directoryCopyBytes=4096, symlinkCopyBytes=0)
            return {'.': {'kind': 'directory', 'role': root.split('-')[-1], 'generation': generation}}, {}

        for generation in (1, 2):
            manifests, budgets = measure(recovery, read, self.roots, originals=sources,
                                        checkpoint=lambda: closed.append(len(rows)))
            self.assertEqual([entry['.']['generation'] for entry in manifests.values()], [generation] * 2)
            self.assertEqual([entry['copyBytes'] for entry in budgets.values()], [4096] * 2)
        self.assertEqual(rows, [('original-workspace', False), ('fixture-workspace', True),
                                ('original-home', False), ('fixture-home', True)] * 2)
        self.assertEqual(closed, [0, 2, 4, 6])

    def test_unverified_originals_and_partial_results_cannot_supply_layouts(self):
        originals = {role: 'original-' + role for role in self.roots}

        def read(source, root, *, allocation=None):
            if allocation is not None:
                allocation.update(device=1, directoryCopyBytes=4096, symlinkCopyBytes=0)
            return {'.': {'sha256': 'b' if root == originals['home'] else 'a'}}, {}

        for bad in [{}, {'home': 'x'}, self.roots, dict.fromkeys(self.roots, 'same')]:
            with self.assertRaisesRegex(RuntimeError, 'independent-startup'):
                measure(recovery, read, self.roots, originals=bad)
        with self.assertRaisesRegex(RuntimeError, 'original-replica-equality'):
            measure(recovery, read, self.roots, originals=originals)
        with self.assertRaisesRegex(RuntimeError, 'source changed'):
            measure(recovery, read, self.roots, originals=originals, checkpoint=self.changed)

    @staticmethod
    def changed(*args, **kwargs):
        raise RuntimeError('source changed during verification')

    @unittest.skipUnless(sys.platform == 'linux', 'requires Linux file metadata')
    def test_real_linux_manifests_and_budgets_equal_at_half_the_file_reads(self):
        with tempfile.TemporaryDirectory() as tmp:
            roots = {role: Path(tmp) / role for role in self.roots}
            for root in roots.values():
                root.mkdir()
                (root / 'empty').mkdir()
                payload = root / 'payload'
                payload.write_bytes(b'fixture' * 1500)
                os.link(payload, root / 'other-name')
                (root / 'shortcut').symlink_to('payload')
                with (root / 'sparse').open('wb') as stream:
                    stream.seek(1024 * 1024)
                    stream.write(b'x')

            def read(source, root, **kw):
                return source.inventory(root, **kw)

            with patch.object(recovery, 'digest', wraps=recovery.digest) as digest:
                expected = reference(read, roots)
                before = digest.call_count
                digest.reset_mock()
                observed = measure(recovery, read, roots)
                self.assertEqual(expected, observed)
                self.assertEqual(before, 12)
                self.assertEqual(digest.call_count, before // 2)
            (roots['home'] / 'payload').write_bytes(b'changed')
            self.assertNotEqual(observed[0], measure(recovery, read, roots)[0])

    @unittest.skipUnless(sys.platform == 'linux', 'requires Linux file metadata')
    def test_verified_layouts_read_every_original_and_independent_copy_once(self):
        import shutil

        with tempfile.TemporaryDirectory() as tmp:
            originals = {role: Path(tmp) / ('original-' + role) for role in self.roots}
            replicas = {role: Path(tmp) / name for role, name in self.roots.items()}
            for role, source in originals.items():
                source.mkdir()
                (source / 'item').write_bytes((role * 4096).encode())
                (source / 'link').symlink_to('item')
                shutil.copytree(source, replicas[role], symlinks=True)

            def read(module, root, **kwargs):
                return module.inventory(root, **kwargs)

            with patch.object(recovery, 'digest', wraps=recovery.digest) as digest:
                for role in originals:
                    self.assertEqual(read(recovery, originals[role])[0], read(recovery, replicas[role])[0])
                expected = measure(recovery, read, replicas)
                self.assertEqual(digest.call_count, 6)
                digest.reset_mock()
                self.assertEqual(measure(recovery, read, replicas, originals=originals), expected)
                self.assertEqual(digest.call_count, 4)
            (replicas['workspace'] / 'item').write_bytes(b'new data')
            with self.assertRaisesRegex(RuntimeError, 'original-replica-equality'):
                measure(recovery, read, replicas, originals=originals)

    @unittest.skipUnless(sys.platform == 'linux', 'requires Linux file metadata')
    def test_change_during_a_read_is_still_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            roots = {role: Path(tmp) / role for role in self.roots}
            for root in roots.values():
                root.mkdir()
                (root / 'item').write_bytes(b'initial')
            original = recovery.digest

            def change(path):
                result = original(path)
                path.write_bytes(b'different bytes')
                return result

            with patch.object(recovery, 'digest', change):
                with self.assertRaisesRegex(RuntimeError, 'Source changed'):
                    measure(recovery, lambda source, root, **kw: source.inventory(root, **kw), roots)


if __name__ == '__main__':
    unittest.main()
