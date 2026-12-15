"""Embed only in a new reviewed startup producer before freezing its source.

The caller supplies the maintained retained-view reader and recovery module.
The initial replica verification and the independent post-start comparison
must remain on either side of the inspection. This function never opens a
path directly, remembers an inventory or accepts an earlier measurement.
"""


def measure_startup_replicas(recovery, retained_inventory, replica_paths):
    """Read each isolated replica once for both its manifest and copy budget."""
    if replica_paths['workspace'] == replica_paths['home']:
        raise RuntimeError('distinct-startup-replicas-required')
    manifests = {}
    budgets = {}
    for role in ('workspace', 'home'):
        root = replica_paths[role]
        allocation = {}
        entries, inodes = retained_inventory(recovery, root, allocation=allocation)
        manifests[str(root)] = entries
        budgets[role] = {
            'device': allocation['device'],
            'copyBytes': recovery.independent_copy_bytes(inodes, allocation),
        }
    if budgets['workspace']['device'] != budgets['home']['device']:
        raise RuntimeError('separate-home-filesystem-budget-required')
    return manifests, budgets
