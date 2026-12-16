"""Read-only checks following the maintained installed identity program.
The parent must never have been opened. Only PID 1 records for the exact
expired unit are used. No application data or log messages are returned.
"""
import os, stat, subprocess, re, time, uuid
from pathlib import Path


def absent(path):
    try:
        path.lstat()
    except FileNotFoundError:
        return True
    return False


def check_parent(operation, parent):
    root = Path('/var/lib/nova-update/release-coordinator') / operation
    before = support.identity(support.protected(root, True, True))
    support.need(absent(root / ('assistant-' + parent)), 'first-session-host-anchor-present')
    support.need(before == support.identity(support.protected(root, True, True)), 'first-session-parent-changed')


def status(data):
    # Use the same protected, existing-only read as postinstall recovery.
    raw = base64.b64decode(data['helper'], validate=True)
    support.need(hashlib.sha256(raw).hexdigest() == data['helperSha256'], 'first-session-status-source-changed')
    ns = {'__name__': 'postinstall_original_status'}
    exec(compile(raw, 'frozen-browser-status', 'exec'), ns)

    def existing(path, uid, gid, mode):
        st = path.lstat()
        support.need(stat.S_ISDIR(st.st_mode) and not stat.S_ISLNK(st.st_mode)
                     and st.st_uid == uid and st.st_gid == gid and stat.S_IMODE(st.st_mode) == mode,
                     'postinstall-original-directory-changed')
        for name in ('accept-request.json', 'acceptance.json', 'close-request.json', 'cleanup.json'):
            support.need(absent(path / name), 'first-session-original-disposition-present')

    def deny(*args, **kwargs):
        raise RuntimeError('postinstall-status-write-forbidden')

    ns['directory'], ns['exact'] = existing, deny
    support.need(data['legacy']['mode'] == 'status', 'first-session-observation-only')
    return ns['main'](data['legacy'])


def manager(unit, deadline):
    # A historical manager receipt plus dead unit and empty cgroup now.
    # This is not a sample of every original process as it exited.
    rows = subprocess.run(['/usr/bin/journalctl', '--quiet', '--no-pager', '-o', 'json', '-n', '20',
                           '--since', '@' + str(deadline // 1000 - 35),
                           'UNIT=' + unit, '_PID=1',
                           '--output-fields=MESSAGE,MESSAGE_ID,UNIT,JOB_RESULT,UNIT_RESULT,INVOCATION_ID,_PID'],
                          timeout=6, capture_output=True)
    support.need(rows.returncode == 0 and not rows.stderr and len(rows.stdout) <= 65536,
                 'first-session-manager-proof-unavailable')
    records = []
    for line in rows.stdout.splitlines():
        item = json.loads(line)
        message = item.get('MESSAGE', '').lower()
        safe = {k: item[k] for k in ('MESSAGE_ID', 'UNIT', 'JOB_RESULT', 'UNIT_RESULT', 'INVOCATION_ID',
                                     '_PID', '__REALTIME_TIMESTAMP') if k in item}
        safe['markers'] = [s for s in ('runtime', 'time limit', 'timeout', 'deactivated', 'terminated',
                                      'stopped', 'oom') if s in message]
        records.append(safe)
    return records


def inspect(data):
    op, parent = data['operationId'], data['parentKey']
    original = data['legacy']['original']
    support.need(os.geteuid() == 0 and str(uuid.UUID(op)) == op and str(uuid.UUID(parent)) == parent
                 and op == original['binding']['operationId'] == result['operationId']
                 and result['readOnly'] is True and 'sessionId' not in original['binding']
                 and time.time() * 1000 > original['deadlineAtMs'], 'first-session-host-binding-changed')
    check_parent(op, parent)
    old = status(data)
    browser = base64.b64decode(data['browser'], validate=True)
    support.need(hashlib.sha256(browser).hexdigest() == data['browserSha256'], 'first-session-browser-source-changed')
    api = {'__name__': 'first_session_browser_inspection'}
    exec(compile(browser, 'current-installed-browser', 'exec'), api)
    options = original['binding']['options']
    path = Path(options['directoryRoot']) / op / 'profile'
    profile = api['verify_idle_profile'](path, api['pwd'].getpwnam(options['user']).pw_uid,
                                         old['files']['worker-identity']['pid'])
    unit = 'nova-browser-' + op + '.service'
    support.need(old['state'] == 'observed' and old['operationId'] == op
                 and not old['ownedPids'] and old['files']['acceptance'] is None,
                 'first-session-previous-browser-active')
    events = manager(unit, original['deadlineAtMs'])
    support.need(not (Path('/sys/fs/cgroup/system.slice') / unit).exists(), 'first-session-cgroup-present')
    for proc in Path('/proc').iterdir():
        if proc.name.isdigit():
            try:
                support.need(unit not in (proc / 'cgroup').read_text(), 'first-session-previous-browser-process')
            except (FileNotFoundError, ProcessLookupError):
                pass
    check_parent(op, parent)
    root = Path('/var/lib/nova-update/release-coordinator') / op
    fs = os.statvfs(root)
    support.need(fs.f_bavail * fs.f_frsize >= 2147483648 + 67108864 and fs.f_favail > 128,
                 'first-session-insufficient-storage')
    return dict(format=1, operationId=op, parentKey=parent, observedAtMs=int(time.time() * 1000),
                hostWrites=False, originalSha256=old['originalSha256'], filesSha256=support.sha(support.enc(old['files'])),
                profileSha256=profile['inventorySha256'], profileCount=profile['entryCount'], profileIdle=True,
                originalState=old['unitState'], records=events, directoryAbsent=True, browserRequestAbsent=True,
                oldCgroupAbsent=True, availableBytes=fs.f_bavail * fs.f_frsize, freeInodes=fs.f_favail)


print(json.dumps(inspect(first_session), separators=(',', ':')))
