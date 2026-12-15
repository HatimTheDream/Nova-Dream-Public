"""Embed only in a new reviewed startup producer before freezing its source.

The caller supplies the maintained retained-view reader and recovery module.
The initial replica verification and the independent post-start comparison
must remain on either side of the inspection. This function never opens a
path directly, remembers an inventory or accepts an earlier measurement.
"""


def measure_startup_replicas(recovery, retained_inventory, replica_paths, *, originals=None, checkpoint=None):
    """Measure both copy budgets with fresh manifests in one inspection.

    During seed verification, call only after physical and SQLite checks on
    both copies. Read each original independently and compare the whole result.
    Callers must verify process closure and storage again before using the pair.
    Nothing survives into the next inspection, restart or restoration.
    """
    if replica_paths['workspace'] == replica_paths['home']:
        raise RuntimeError('distinct-startup-replicas-required')
    if originals is not None:
        if set(originals) != {'workspace', 'home'} or len({
                originals['workspace'], originals['home'],
                replica_paths['workspace'], replica_paths['home']}) != 4:
            raise RuntimeError('independent-startup-origins-required')
    manifests = {}
    budgets = {}
    for role in ('workspace', 'home'):
        root = replica_paths[role]
        if checkpoint is not None:
            checkpoint()
        if originals is not None:
            expected = retained_inventory(recovery, originals[role])[0]
        allocation = {}
        entries, inodes = retained_inventory(recovery, root, allocation=allocation)
        if originals is not None:
            if entries != expected:
                raise RuntimeError('maintained-original-replica-equality-required')
            del expected
        manifests[str(root)] = entries
        budgets[role] = {
            'device': allocation['device'],
            'copyBytes': recovery.independent_copy_bytes(inodes, allocation),
        }
    if budgets['workspace']['device'] != budgets['home']['device']:
        raise RuntimeError('separate-home-filesystem-budget-required')
    return manifests, budgets
