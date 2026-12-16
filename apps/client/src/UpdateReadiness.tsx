import type { SoftwareUpdateBlocker, SoftwareUpdateStatus } from '../../../packages/domain/software-update';
import { activityGroups, connectorProfile } from '../../../packages/domain/update-readiness';
import type { ActivityGroup, ConnectionSignal, ConnectionSignals, UpdateReadiness } from '../../../packages/domain/update-readiness';
import { Check, CircleHelp, Clock3, Link2 } from './icons';

const activity: Record<ActivityGroup, string> = {
  voice:'Voice or dictation', schedules:'Automatic work', recovery:'Backup or recovery', connections:'Account connections',
  agents:'Agent work', messages:'Mail or calendar changes', changes:'Changes being saved', unknown:'Other work',
};
const labels: Record<keyof ConnectionSignals, string> = {
  protocol:'Gateway protocol', runtime:'Runtime version', model:'Model access',
  voice:'Voice chat', team:'Agent assignments', direct:'Direct agents', scheduleRead:'Schedule list',
  scheduleHistory:'Schedule history', scheduleRevision:'Schedule revisions',
};
const descriptions: Record<ConnectionSignal, string> = {
  reported:'Reported', unknown:'Unknown', version:'Outside supported versions', methods:'Feature missing', access:'Access missing',
};

export function UpdateWork({readiness, blocker}: {readiness:UpdateReadiness; blocker?:SoftwareUpdateBlocker}) {
  const first = blocker ? activityGroups([blocker.code])[0] : undefined;
  const others = readiness.activity?.groups.filter(group => group !== first) ?? [];
  if (!others.length && !blocker) return null;
  const list = new Intl.ListFormat('en').format(others.map(group => activity[group]?.toLowerCase() ?? 'other work'));
  return <aside className="update-work" aria-label="Work before an update">
    <Clock3 size={19} aria-hidden="true"/>
    <div><strong>Before Updating</strong>
      {blocker && <p>{blocker.message}</p>}
      {!!others.length && <p>{blocker ? 'Also pending' : 'Pending'} · {list}</p>}
    </div>
  </aside>;
}

function RuntimeVersions({status}: {status:SoftwareUpdateStatus}) {
  const {installed:{agent}, agentUpdate, release} = status;
  if (agent.id !== 'openclaw' || agent.state !== 'ready' || !agent.version) return null;
  const offered = status.availability === 'available' ? release?.agentVersion : undefined;
  const newer = agentUpdate?.state === 'available' ? agentUpdate.version : undefined;
  const versions: [string,string][] = [[offered === agent.version ? 'Installed And Included' : 'Installed',agent.version]];
  if (offered && offered !== agent.version) versions.push(['Included',offered]);
  if (newer && newer !== agent.version && newer !== offered) versions.push(['Upstream',newer]);
  if (versions.length === 1) return null;
  const columns = [
    {title:'Host',list:connectorProfile.managed},
    {title:'Direct',list:connectorProfile.direct},
    {title:'Jobs',list:connectorProfile.scheduleRevision},
  ];
  return <div className="runtime-versions">
    <table>
      <caption>OpenClaw Versions</caption>
      <thead><tr><th scope="col">Version</th>{columns.map(c => <th key={c.title} scope="col">{c.title}</th>)}</tr></thead>
      <tbody>{versions.map(([label,version]) => <tr key={version}>
        <th scope="row">{label}<span>{version}</span></th>
        {columns.map(({list,title}) => <td key={title}>{list.some(v => v===version)
          ? <span role="img" aria-label="Listed"><Check size={17} decorative/></span>
          : <span role="img" aria-label="Unlisted">—</span>}</td>)}
      </tr>)}</tbody>
    </table>
    <p>Checks mark versions this Nova build lists for the managed host, direct agents and scheduled job revisions. Permissions and startup checks still apply.</p>
    {newer && newer !== offered && newer !== agent.version && <p>The upstream version is separate from the update offered here.</p>}
  </div>;
}

export function ConnectionChecks({readiness,status}: {readiness:UpdateReadiness;status?:SoftwareUpdateStatus}) {
  const {connection, activity:sample} = readiness;
  const keys = Object.keys(labels) as (keyof ConnectionSignals)[];
  const reported = keys.filter(key => connection[key] === 'reported').length;
  return <details className="update-signals">
    <summary><strong><Link2 size={18} aria-hidden="true"/>Connection Checks</strong><span>{reported} of {keys.length} reported</span></summary>
    {status && <RuntimeVersions status={status}/>}
    <p>Current connection · Based on OpenClaw’s version, features and permissions. Each action has its own checks.</p>
    <dl>{keys.map(key => {
      const state = connection[key];
      const Mark = state === 'reported' ? Check : CircleHelp;
      return <div key={key}><dt>{labels[key]}</dt><dd data-result={state}><Mark size={15} aria-hidden="true"/>{descriptions[state] ?? 'Unknown'}</dd></div>;
    })}</dl>
    <p>{sample ? <>Work checked at {new Date(sample.observedAt).toLocaleTimeString(undefined, {hour:'numeric',minute:'2-digit',second:'2-digit'})}.
      {sample.groups.length ? ' Work was still pending.' : ' No local blockers were reported.'}</> : 'Recent work status is unavailable.'} The host rechecks work and recovery before installing.</p>
  </details>;
}
