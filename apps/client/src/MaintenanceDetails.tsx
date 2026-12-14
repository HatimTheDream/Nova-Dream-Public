import { useSyncExternalStore } from 'react';
import { maintenance } from './maintenance';

const repairs = {
  copy: ['Offline copy rebuilt', 'Offline copy unavailable'],
  read: ['Fresh copy fetched', 'Refresh unsuccessful'],
  memory: ['Old cache entry released', 'Cache limit reached'],
};
const time = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** A session receipt for local repairs. The host installer has its own status. */
export function MaintenanceDetails({ online }: { online: boolean }) {
  const {
    checked,
    repairs: history,
    skipped,
  } = useSyncExternalStore(maintenance.subscribe, maintenance.read);
  const current = !online ? 'Offline' : checked ? 'Last check ' + time(checked) : 'Waiting for a refresh';

  return (
    <details className="settings-about maintenance-details">
      <summary>
        Automatic repairs <span>{current}</span>
      </summary>
      <p>
        Nova checks for stale responses and limits temporary storage as you work. On a local desktop it also
        repairs the offline copy from a confirmed refresh.
      </p>
      <dl className="settings-versions">
        {skipped > 0 && (
          <div>
            <dt>Unchanged writes skipped</dt>
            <dd>{skipped}</dd>
          </div>
        )}
        {history.map(({ check, at, ok }, index) => (
          <div key={at + ':' + index}>
            <dt>{repairs[check][ok ? 0 : 1]}</dt>
            <dd>{time(at)}</dd>
          </div>
        ))}
      </dl>
      <p>
        {history.length ? 'Recent attempts in this window.' : 'No repairs attempted in this window.'} Drafts
        and software installs stay separate.
      </p>
    </details>
  );
}
