import type { ChatGptAccountStatus } from '../../../packages/domain/sign-in';
import type { UsageWindow } from '../../../packages/domain/usage';
import { ArrowDown, ArrowUp, Check, ChevronDown } from './icons';
import { accountGroups, accountHealth, accountOrder, accountTime, allowanceLabel, moveAccount, remainingAllowance } from './chatgpt-account-controls';
import './chatgpt-accounts.css';

export function AllowanceWindows({ windows, label }: { windows: UsageWindow[]; label: string }) {
  return <div className="usage-windows">{windows.map((window, index) => {
    const left = remainingAllowance(window.usedPercent), title = allowanceLabel(window.label);
    return <div className={`usage-window ${left !== null && left <= 10 ? 'usage-low' : ''}`} key={`${window.label}:${index}`}>
      <div className="usage-window-label"><span>{title}</span><strong>{left === null ? 'Unavailable' : `${Math.round(left)}% Left`}</strong></div>
      {left !== null && <progress aria-label={`${label} · ${title} Remaining`} max={100} value={left}/>}
      <p>{accountTime(window.resetAt) ? `Resets ${accountTime(window.resetAt)}` : 'Reset Time Not Reported'}</p>
    </div>;
  })}</div>;
}

export function ChatGptAccountList({ status, disabled, stale = false, reconnect, reorder }: {
  status: ChatGptAccountStatus; disabled: boolean; stale?: boolean;
  reconnect: (profileId: string) => void; reorder: (profileIds: string[]) => void;
}) {
  const groups = accountGroups(status);
  const ids = groups.map(({ account }) => account.profileId);
  const preferredIndex = groups.findIndex(({ account, shared }) =>
    [account, ...shared].some(profile => profile.profileId === status.preferredProfileId));
  const move = (id: string, destination: number) => {
    const next = moveAccount(ids, id, destination);
    reorder(next.flatMap(key => {
      const { account, shared } = groups.find(group => group.account.profileId === key)!;
      return [account, ...shared].map(profile => profile.profileId);
    }));
  };
  return <div className="chatgpt-accounts">{groups.map(({ account, shared }, index) => {
    const id = account.profileId, preferred = preferredIndex === index;
    const rank = preferred ? 'Preferred' : preferredIndex >= 0
      ? `Backup ${index < preferredIndex ? index + 1 : index}`
      : groups.length > 1 ? 'Automatic' : '';
    const locked = disabled || stale;
    const problem = shared.some(profile => profile.health === 'reconnect');
    const profiles = [account, ...shared];
    const usage = account.usage;
    return <details className="chatgpt-account settings-account-row" key={id}>
      <summary>
        <span className="account-identity">
          <strong>{account.label}</strong>
          {account.email && account.email !== account.label && <span className="metadata">{account.email}</span>}
          <span className="metadata">
            {!stale && account.health === 'ready' && <Check size={15} aria-hidden="true"/>}
            {stale ? 'Last Known · ' : ''}{accountHealth(account.health)}
            {account.health === 'cooldown' && accountTime(account.cooldownUntil) ? ` Until ${accountTime(account.cooldownUntil)}` : ''}
            {rank && ` · ${rank}`}
            {shared.length > 0 && ` · ${shared.length + 1} Sign-Ins`}
            {problem && ' · Sign-In Needed'}
          </span>
        </span>
        <span className="account-disclosure">{account.health === 'reconnect' ? 'Reconnect' : 'Manage'}<ChevronDown size={16}/></span>
      </summary>
      <div className="account-expanded">
        {shared.length > 0 && <p>These sign-ins share one ChatGPT allowance.</p>}
        {!account.duplicateOf && !!usage.windows.length && usage.state !== 'unavailable' && <div className="account-meter">
          {(stale || usage.state === 'stale') && <span className="metadata">Last Known Allowance</span>}
          <AllowanceWindows windows={usage.windows} label={account.label}/>
        </div>}
        {groups.length > 1 && preferredIndex < 0 && <p>Nova chooses an available account automatically.</p>}
        <div className="setup-actions">
          {!shared.length && <button disabled={locked} onClick={() => reconnect(id)}>Reconnect</button>}
          {!preferred && groups.length > 1 && !account.duplicateOf &&
            <button disabled={locked || !status.canManage} onClick={() => move(id, 0)}>Make Preferred</button>}
          {groups.length > 2 && index > 0 && <span className="chatgpt-order-controls">
            <button className="icon-button" aria-label={`Move ${account.label} Earlier`} title="Move Earlier" disabled={locked || !status.canManage || index < 2} onClick={() => move(id, index - 1)}><ArrowUp size={16}/></button>
            <button className="icon-button" aria-label={`Move ${account.label} Later`} title="Move Later" disabled={locked || !status.canManage || index === groups.length - 1} onClick={() => move(id, index + 1)}><ArrowDown size={16}/></button>
          </span>}
        </div>
        {!!shared.length && profiles.map((profile, i) => <div className="account-extra" key={profile.profileId}>
          <span>Sign-In {i + 1}<span className="metadata">{stale ? 'Last Known · ' : ''}{accountHealth(profile.health)}
            {profile.health === 'cooldown' && accountTime(profile.cooldownUntil) ? ` Until ${accountTime(profile.cooldownUntil)}` : ''}</span></span>
          <button aria-label={`Reconnect Sign-In ${i + 1}`} disabled={locked} onClick={() => reconnect(profile.profileId)}>Reconnect</button>
        </div>)}
      </div>
    </details>;
  })}</div>;
}

export function ChatGptAccountAllowances({ status, stale = false, numbered }: { status: ChatGptAccountStatus; stale?: boolean; numbered?: boolean }) {
  return <>{accountOrder(status).map((id, index) => {
    const account = status.accounts!.find(value => value.profileId === id)!, usage = account.usage;
    const time = accountTime(usage.reportedAt ?? usage.checkedAt);
    return <section className="usage-provider" key={id} data-stale={stale || usage.state === 'stale'} aria-label={`${account.label} Allowance`}>
      <div className="section-heading"><h3>{numbered && <span className="meter-index">{index + 1}</span>}{account.label}</h3>{status.preferredProfileId === id && <span className="status-pill done">Preferred</span>}</div>
      <p className="metadata">{accountHealth(account.health)}{usage.plan ? ` · ${usage.plan}` : ''}</p>
      <p className="settings-footnote">{stale || usage.state === 'stale' ? 'Last Known · ' : ''}{time ? `${usage.reportedAt ? 'Reported' : 'Checked'} ${time}` : 'No Account Usage Timestamp Reported'}</p>
      {account.duplicateOf ? <p className="metadata">Shares An Existing Account Allowance</p> : usage.state === 'unavailable' ? <p className="metadata">Allowance Unavailable</p> : <>
        {usage.windows.length ? <AllowanceWindows windows={usage.windows} label={account.label}/> : <p className="metadata">No Allowance Windows Reported</p>}
        {usage.credits !== null && <p className="metadata">{new Intl.NumberFormat().format(usage.credits)} Credits Available</p>}
      </>}
    </section>;
  })}</>;
}
