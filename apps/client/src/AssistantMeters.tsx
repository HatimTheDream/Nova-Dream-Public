import { useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { ConversationHistory } from '../../../packages/domain/assistant';
import { Dialog } from './ui';
import { ChatGptAccountAllowances } from './ChatGptAccounts';
import { ConversationAccountSelect, type useConversationAccount } from './ConversationAccount';
import { assistantLead } from './assistant-people';
import { contextMeter, usageSummary } from './assistant-meters';
import { NovaAssistantMark } from './NovaAssistantMark';
import { RefreshCw, Users, Folder, File } from './icons';
import './assistant-meters.css';

type Props = {
  snapshot: Snapshot; account: ReturnType<typeof useConversationAccount>; history?: ConversationHistory;
  live: boolean; refreshContext: () => void; files: number; memories?: number; project?: string;
  accounts: () => void; sources: () => void; memory: () => void; team?: () => void;
};
const count = (value: number) => new Intl.NumberFormat().format(value);

export function AssistantMeters({ snapshot, account, history, live, refreshContext, files, memories, project, accounts, sources, memory, team }: Props) {
  const [panel, show] = useState<'context' | 'usage' | 'profile'>();
  const [checking, setChecking] = useState(false);
  const lead = assistantLead(snapshot)?.value;
  const conversation = account.conversation;
  const usage = usageSummary(account.status, account.stale, conversation?.preferredAccountId);
  const meter = contextMeter(conversation, history, live);
  const pct = meter?.percent;
  const separate = usage.length > 1 && usage[0].index !== usage[1].index;
  const sameWindow = separate && usage[0].label === usage[1].label;
  const usageTitle = usage.map(w => w.account + ' · ' + w.label + ' · ' + w.left + '% left').join('\n');
  const close = () => show(undefined);
  const go = (action: () => void) => { close(); action(); };
  async function check() {
    setChecking(true);
    try { await account.refresh(true); } finally { setChecking(false); }
  }
  return <>
    <div className="assistant-meters" role="group" aria-label="Assistant Details">
      <button type="button" className="meter-lead" onClick={() => show('profile')} aria-haspopup="dialog"
        title="Assistant Profile" aria-label={'Assistant Profile · ' + (lead?.name ?? 'Nova')}>
        <NovaAssistantMark/><span>{lead?.name ?? 'Nova'}</span>
      </button>
      <button type="button" className="meter-context" aria-label={pct != null ? 'Context · ' + pct + '% used' : 'Context'} onClick={() => { show('context'); if (live && meter?.used == null) refreshContext(); }} aria-haspopup="dialog"
        title={pct != null && meter?.used != null ? count(meter.used) + ' of ' + count(meter.limit) + ' tokens used' : 'Review Message Context'}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="2.5" opacity=".26"/>
          <circle cx="10" cy="10" r="7.5" pathLength="100" stroke="currentColor" strokeWidth="2.5"
            strokeDasharray={(pct ?? 0) + ' 100'} transform="rotate(-90 10 10)"/>
        </svg>
        Context{pct != null && <strong data-near={pct >= 85}>{pct}%<span> used</span></strong>}
      </button>
      <button type="button" className="meter-usage" onClick={() => show('usage')} aria-haspopup="dialog"
        aria-label={'Usage' + (usageTitle ? ' · ' + usageTitle : '')} title={usageTitle || 'Account Usage'}>
        <span>Usage</span>
        {!!usage.length && <>
          {sameWindow && <small className="meter-wide">{usage[0].label}</small>}
          {usage.map((w, index) => <span className="meter-balance" key={index}>
            {!sameWindow && <small>{w.label}</small>}
            {separate && <span className="meter-index">{w.index}</span>}
            <strong data-near={w.left <= 10}>{w.left}%</strong>
          </span>)}
          <span>left</span>
        </>}
        {!usage.length && <span className="meter-wide">{account.stale ? 'Unavailable' : 'Details'}</span>}
      </button>
    </div>
    {panel === 'usage' && <Dialog title="Usage And Accounts" size="choice" close={close}>
      <div className="meter-details">
        {conversation && <ConversationAccountSelect {...account}/>}
        {account.error && <p className="field-error" role="alert">{account.error}</p>}
        {account.status?.accounts?.length ? <ChatGptAccountAllowances status={account.status} stale={account.stale} numbered={separate}/>
          : <p role="status">{account.status?.state === 'empty' ? 'Connect a ChatGPT account to see its allowance.' :
            account.stale || account.status || !live ? 'No current allowance report.' : 'Checking usage…'}</p>}
        <div className="button-row">
          <button type="button" disabled={checking} onClick={() => void check()}><RefreshCw size={16}/>{checking ? 'Checking…' : 'Refresh Usage'}</button>
          <button type="button" onClick={() => go(accounts)}>Manage Accounts</button>
        </div>
      </div>
    </Dialog>}
    {panel === 'context' && <Dialog title="Conversation Context" size="choice" close={close}>
      <div className="meter-details">
        {meter && meter.used != null ? <section>
          <h3>{pct}% Used</h3>
          <progress aria-label="Context Used" max={meter.limit} value={Math.min(meter.used, meter.limit)}/>
          <p>{count(meter.used)} of {count(meter.limit)} tokens in the last reported turn. {count(meter.left!)} remaining.</p>
        </section> : <p>{!conversation ? 'The first reply can report how much context this chat uses.' :
          meter ? 'Context window of ' + count(meter.limit) + ' tokens. No current usage count.' :
          'No current context count for this chat.'}</p>}
        <p className="metadata">Context is the information the model can use at once. Long chats can be summarized as the window fills.</p>
        <h3>Next Message</h3>
        <div className="meter-links">
          <button type="button" onClick={() => go(sources)}><Folder size={18}/><span>{project || 'No Project'} · {files} {files === 1 ? 'File' : 'Files'}</span></button>
          <button type="button" onClick={() => go(memory)}><File size={18}/>{memories == null ? 'Saved Memories' : memories + (memories === 1 ? ' Saved Memory' : ' Saved Memories')}</button>
          <button type="button" onClick={() => show('profile')}><NovaAssistantMark/>{lead ? lead.name + ' · Chief Of Staff' : 'Assistant Profile'}</button>
        </div>
      </div>
    </Dialog>}
    {panel === 'profile' && <Dialog title="Assistant Profile" size="choice" close={close}>
      <div className="meter-details">
        <div className="meter-person"><NovaAssistantMark/><div><h3>{lead?.name ?? 'Nova'}</h3>
          <p>{lead ? 'Chief Of Staff · My Team' : 'Assistant'}</p></div></div>
        {lead ? <>
          {lead.purpose && <p dir="auto">{lead.purpose}</p>}
          <p className="metadata">This profile guides new chats, messages and voice calls. Assistant permissions stay under your control.</p>
          <details><summary>Instructions And Limits</summary><p dir="auto">{lead.instructions}</p><p dir="auto">{lead.nonGoals}</p></details>
        </> : <p>In Agents, open Match Roles and choose a chief of staff to guide your chats and calls.</p>}
        {team && <button type="button" onClick={() => go(team)}><Users size={17}/>Open My Team</button>}
      </div>
    </Dialog>}
  </>;
}
