import { LoadingRing } from './ModuleLoading';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { lazy } from './preload-lazy';
import type { AppIconChoice, Snapshot } from '../../../packages/domain/contracts';
import type { AccessContext } from '../../../packages/domain/phone';
import { Connections } from './Connections';
import { ProviderAccounts } from './ProviderAccounts';
import { MaintenanceDetails } from './MaintenanceDetails';
import { AboutSettings } from './AboutSettings';
import { clientIdentity } from './client-identity';
import { loadedUpdateTitle, releaseTitle } from './release-title';
import { ComposerMenu } from './ComposerMenu';
import { Archive, ArrowLeft, ArrowRight, ChevronDown, Device, Download, Link2, MessageSquare, Search, Settings2, X, Zap } from './icons';
import { findSettings, type SettingTarget } from './settings-find';
import { SettingsAppearance } from './SettingsAppearance';
import './settings.css';
import './settings-layout.css';

const GitHubConnection = lazy(() => import('./GitHubConnection').then(module => ({ default: module.GitHubConnection })));
const PhoneSettings = lazy(() => import('./Phone').then(module => ({ default: module.PhoneSettings })));
const StorageSettings = lazy(() => import('./StorageSettings').then(module => ({ default: module.StorageSettings })));
const InstallSettings = lazy(() => import('./InstallSettings').then(module => ({ default: module.InstallSettings })));
const UsageSettings = lazy(() => import('./UsageSettings').then(module => ({ default: module.UsageSettings })));
const SoftwareUpdateSettings = lazy(() => import('./SoftwareUpdateSettings').then(module => ({ default: module.SoftwareUpdateSettings })));
const categories = [
  { id: 'general', label: 'Appearance', icon: Settings2, description: 'Theme, text, timezone, motion and sound.', scope: 'Preview your changes before saving.' },
  { id: 'accounts', label: 'Accounts', icon: Link2, description: 'Mail, calendar, contacts and ChatGPT.', scope: 'Connections on this host' },
  { id: 'assistant', label: 'Assistant Setup', icon: MessageSquare, description: 'OpenClaw, models and voice.', scope: 'Model access, voice and the OpenClaw connection.' },
  { id: 'usage', label: 'Usage', icon: Zap, description: 'AI allowance and activity.', scope: 'Reported readings · Availability varies' },
  { id: 'phone', label: 'Devices', icon: Device, description: 'Installation, computers and pairing.', scope: 'This device and linked devices' },
  { id: 'data', label: 'Backups & Recovery', icon: Archive, description: 'Storage, encryption and recovery copies.', scope: 'Workspace and browser storage' },
  { id: 'updates', label: 'Updates', icon: Download, description: 'New versions, timing and progress.', scope: 'Host software · Interface on this device' },
] as const;
export type SettingsSection = typeof categories[number]['id'];
// Existing app actions retain their original six section IDs. Index/Updates are local views.
export type SettingsTab = SettingsSection | 'index';
export type SettingsDraftSummary = { scope: string; changes: number; saving: boolean; retentionFailed: boolean };

// Keep visited forms mounted: secrets and original operations stay with their owner.
export function SettingsPanel({ id, active, eager = false, children }: { id: SettingsSection; active: boolean; eager?: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active || eager);
  useEffect(() => { if (active || eager) setVisited(true); }, [active, eager]);
  return <section id={`settings-panel-${id}`} aria-label={categories.find(item => item.id === id)!.label} hidden={!active} inert={!active} className="settings-panel">
    {(active || visited || eager) && <Suspense fallback={<LoadingRing label="Opening settings…"/>}>{children}</Suspense>}
  </section>;
}

function RetainedConnections(props: Parameters<typeof Connections>[0]) {
  const [visited, setVisited] = useState(props.section !== null);
  useEffect(() => { if (props.section !== null) setVisited(true); }, [props.section]);
  return visited || props.section !== null ? <Connections {...props}/> : null;
}

export function SettingsPage({ appIcon, selected, select, snapshot, online, access, general, openAssistant, returnTo, draft, catalog }: {
  appIcon: AppIconChoice; selected: SettingsTab; select: (tab: SettingsTab) => void; snapshot: Snapshot; online: boolean;
  access?: AccessContext; general: ReactNode; openAssistant: () => void; draft?: SettingsDraftSummary;
  returnTo?: { label: string; open: () => void };
  catalog?: Parameters<typeof Connections>[0]['catalog'];
}) {
  const phone = access?.surface === 'phone';
  const sections = categories.filter(section => !phone || section.id === 'general' || section.id === 'phone');
  const current = selected === 'index' ? undefined : sections.find(section => section.id === selected) ?? sections.find(section => section.id === 'phone');
  const currentId = current?.id ?? 'index';
  const identity = `${snapshot.epoch}:${snapshot.deviceId}`;
  const recoveryPaused = !!(access?.recovery || access?.recoveryLocal);
  const keptDraft = draft?.scope === identity ? draft : undefined;
  const hasChanges = !!keptDraft && (keptDraft.changes > 0 || keptDraft.saving);
  const heading = useRef<HTMLHeadingElement>(null), page = useRef<HTMLElement>(null);
  const previous = useRef<SettingsTab | undefined>(undefined), positions = useRef(new Map<SettingsTab, number>());
  const scope = `${identity}:${phone ? 'paired' : 'owner'}:${recoveryPaused}`;
  const [input, setInput] = useState({ scope, text:'' });
  const query = scope === input.scope ? input.text : '';
  const search = useRef<HTMLInputElement>(null);
  const results = findSettings(sections, query, { phone, recovery:recoveryPaused });
  const indexButtons = useRef(new Map<string, HTMLButtonElement>());
  const pending = useRef<{ scope: string; target: SettingTarget } | null>(null);
  const previousResult = useRef<string | undefined>(undefined);
  const clear = () => { setInput({ scope, text:'' }); search.current?.focus(); };
  const choose = (next: SettingsTab, target?: SettingTarget) => {
    pending.current = target ? { scope, target } : null;
    if (currentId === 'index' && next !== 'index') previousResult.current = target ?? next;
    select(next);
  };
  useEffect(() => {
    if (input.scope === scope) return;
    setInput({ scope, text:'' });
    previousResult.current = undefined; pending.current = null;
  }, [scope, input.scope]);
  useEffect(() => {
    const prior = previous.current;
    if (prior === currentId) return;
    previous.current = currentId;
    const link = pending.current; pending.current = null;
    if (page.current) page.current.scrollTop = positions.current.get(currentId) ?? 0;
    if (document.querySelector('dialog[open]')) return;
    if (currentId === 'index' && prior !== undefined && prior !== 'index') {
      const button = indexButtons.current.get(previousResult.current ?? prior) ?? indexButtons.current.get(prior);
      previousResult.current = undefined;
      (button ?? search.current ?? heading.current)?.focus({ preventScroll: true });
      button?.scrollIntoView?.({ block:'nearest' });
      return;
    }
    heading.current?.focus({ preventScroll: true });
    if (prior !== 'index' || link?.scope !== scope ||
        currentId !== (link.target === 'models' ? 'assistant' : 'general')) return;
    const root = page.current;
    if (!root) return;
    const locate = () => {
      const node = root.querySelector<HTMLElement>(link.target === 'models'
        ? '.settings-connection-owner [data-setting="models"]'
        : `#settings-panel-general [data-setting="${link.target}"]`);
      if (!node || !node.getClientRects().length) return false;
      if (link.target === 'models') {
        const list = node.closest('details');
        if (list) list.open = true;
      }
      node.focus({ preventScroll:true });
      node.scrollIntoView({ block:'center' });
      return true;
    };
    // Appearance is eager but its module may still be loading. Never pull
    // focus back once the user leaves this heading or another dialog opens.
    const mounted = () => root.querySelector(link.target === 'models' ? '.settings-connection-owner' : '.general-settings');
    if (locate() || mounted()) return;
    const observer = new MutationObserver(() => {
      if (document.activeElement !== heading.current || document.querySelector('dialog[open]') ||
        locate() || mounted()) observer.disconnect();
    });
    observer.observe(root, { childList:true, subtree:true });
    return () => observer.disconnect();
  }, [currentId, scope]);
  const filtering = !!query.trim();
  const grouped = !filtering && !phone;
  const destination = ({ section, name, target, description }: typeof results[number]) => {
    const key = target ?? section.id;
    return <button type="button" className="settings-destination" data-section={section.id} key={key}
      ref={node => { if (node) indexButtons.current.set(key, node); else indexButtons.current.delete(key); }}
      onClick={() => choose(section.id, target)}>
      <section.icon size={22} decorative/>
      <span><strong>{name}</strong><span>{description}</span>
        {section.id === 'general' && !target && hasChanges && <small>Unsaved changes</small>}
        {section.id === 'updates' && snapshot.softwareUpdate && <small>Update available</small>}
      </span><ArrowRight size={16} decorative/>
    </button>;
  };
  const group = (title: string, ids: SettingsSection[]) => <section className="settings-category" aria-label={title}>
    <h2>{title}</h2>
    <div className="settings-rows">{results.filter(r => ids.includes(r.section.id)).map(destination)}</div>
  </section>;
  const release = [releaseTitle(clientIdentity.version), loadedUpdateTitle(clientIdentity.version)].filter(Boolean).join(' · ');
  return <main ref={page} onScroll={event => positions.current.set(currentId, event.currentTarget.scrollTop)} className="page-scroll settings-page" aria-label="Settings">
    {returnTo && <div className="settings-return"><button className="compact-action compact-utility" onClick={returnTo.open}><ArrowLeft size={16}/>Back To {returnTo.label}</button></div>}
    <div className="settings-frame" data-detail={!!current || undefined}>
    {current && <nav className="settings-section-navigation" aria-label="Settings sections">
      <button type="button" className="compact-action compact-utility" onClick={() => choose('index')}><ArrowLeft size={15}/>{query.trim() ? 'Results' : 'All Settings'}</button>
      <ComposerMenu label="Change Settings Section" text="Sections" icon={<ChevronDown size={15}/>} placement="below" align="right" kind="menu" className="settings-section-menu">{close => <div className="compact-choice-menu">{sections.map(section => <button className="compact-action" role="menuitemradio" aria-checked={currentId === section.id} key={section.id} onClick={() => { close(); choose(section.id); }}>{section.label}</button>)}</div>}</ComposerMenu>
      <div className="settings-side-list">
        {sections.map(section => <button type="button" key={section.id} aria-current={currentId === section.id ? 'page' : undefined}
          onClick={() => choose(section.id)}><section.icon size={18} decorative/>{section.label}</button>)}
      </div>
    </nav>}
    <div className="settings-main">
    <header className="settings-titlebar">
      <h1 ref={heading} tabIndex={-1} className="settings-heading">{current?.label ?? 'Settings'}</h1>
      {!current && <button className="settings-version" aria-label={release} title={release}
        onClick={() => choose(phone ? 'phone' : 'updates')}>
        <span>{releaseTitle(clientIdentity.version)}</span>
        {loadedUpdateTitle(clientIdentity.version) && <span className="settings-release-name"> · {loadedUpdateTitle(clientIdentity.version)}</span>}
        <ArrowRight size={15} decorative/>
      </button>}
      {(current || phone) && <p className="settings-scope">{current?.scope ?? 'Appearance and access for this paired phone.'}</p>}
    </header>
    {hasChanges && currentId !== 'general' && <div className="settings-draft-summary" role="status"><span>{keptDraft.saving ? 'Saving appearance changes…' : `${keptDraft.changes} unsaved appearance ${keptDraft.changes === 1 ? 'change' : 'changes'}`}{keptDraft.retentionFailed ? ' · Kept only in this window' : ''}</span><button className="compact-action compact-utility" onClick={() => choose('general')}>Review Changes</button></div>}
    <div className="settings-layout">
      <section className="settings-index" aria-label="All Settings" hidden={!!current} inert={!!current}>
        <div className="settings-search">
          <Search size={19} decorative/>
          <input ref={search} type="text" autoComplete="off" placeholder="Find a setting" aria-label="Find a setting"
            value={query} enterKeyHint="search" onChange={event => setInput({ scope, text:event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); clear(); }
              if (event.key === 'Enter' && results.length && !event.repeat) {
                event.preventDefault();
                const first = results[0];
                if (results.length === 1) choose(first.section.id, first.target);
                else indexButtons.current.get(first.target ?? first.section.id)?.focus();
              }
            }}/>
          {query && <button type="button" aria-label="Clear settings search" onClick={clear}><X size={18}/></button>}
        </div>
        <span role="status" className="sr-only">{query.trim() ? `${results.length} matching setting${results.length === 1 ? '' : 's'}` : ''}</span>
        {grouped ? <div className="settings-overview">
          <section className="settings-personal" aria-label="Appearance">
            {results.filter(r => r.section.id === 'general').map(destination)}
            <SettingsAppearance appIcon={appIcon} theme={snapshot.layout.value.theme} open={target => choose('general', target)}
              remember={(target, node) => {
                if (node) indexButtons.current.set(target, node);
                else indexButtons.current.delete(target);
              }}/>
          </section>
          <div className="settings-categories">
            {group('Accounts And AI', ['accounts','assistant','usage'])}
            {group('Devices And Data', ['phone','data','updates'])}
          </div>
        </div> : results.length > 0 && <div className="settings-rows settings-matches">{results.map(destination)}</div>}
        {!results.length && <div className="settings-search-empty">
          <h2>No Matching Settings</h2>
          <p>{phone ? 'Try a setting available on this phone, like text size.' : 'Try a shorter term, like sound or backup.'}</p>
          <button type="button" onClick={clear}>Show All Settings</button>
        </div>}
      </section>
      <div className="settings-content">
        <SettingsPanel id="general" active={currentId === 'general'} eager>{general}</SettingsPanel>
        {!phone && <SettingsPanel id="accounts" active={currentId === 'accounts'}><section className="card settings-card settings-accounts"><h2>Connected providers</h2>{recoveryPaused && <p className="notice">Connections are paused in this copy. Open Backups & Recovery to review recovery.</p>}<ProviderAccounts snapshot={snapshot} online={online && !recoveryPaused} recoveryPaused={recoveryPaused} active={currentId === 'accounts'}/>{!recoveryPaused && <GitHubConnection epoch={snapshot.epoch}/>}</section></SettingsPanel>}
        {!phone && <RetainedConnections key={identity} catalog={catalog} section={currentId === 'accounts' || currentId === 'assistant' ? currentId : null} openAccounts={() => choose('accounts')} openSetup={() => choose('assistant')} recoveryPaused={recoveryPaused} remoteHost={access?.surface === 'web'} snapshot={snapshot} online={online} openAssistant={openAssistant}/>}
        {!phone && <SettingsPanel id="usage" active={currentId === 'usage'}><UsageSettings identity={identity} active={currentId === 'usage'} online={online && !recoveryPaused}/></SettingsPanel>}
        <SettingsPanel id="phone" active={currentId === 'phone'}><InstallSettings appIcon={appIcon} epoch={snapshot.epoch} access={access} active={currentId === 'phone'}/>{access?.surface === 'web' ? <details className="settings-disclosure"><summary>Optional Tailscale device pairing</summary><div className="settings-disclosure-body"><PhoneSettings epoch={snapshot.epoch} deviceId={snapshot.deviceId} access={access}/></div></details> : <PhoneSettings epoch={snapshot.epoch} deviceId={snapshot.deviceId} access={access}/>} {phone && <AboutSettings identity={identity} active={currentId === 'phone'} online={online}/>}</SettingsPanel>
        {!phone && <SettingsPanel id="data" active={currentId === 'data'}><StorageSettings remoteHost={access?.surface === 'web'} epoch={snapshot.epoch} deviceId={snapshot.deviceId}/></SettingsPanel>}
        {!phone && (
          <SettingsPanel id="updates" active={currentId === 'updates'}>
            <SoftwareUpdateSettings
              identity={identity}
              epoch={snapshot.epoch}
              active={currentId === 'updates'}
              online={online}
              restricted={recoveryPaused ? 'Updates are paused while this copy is in recovery.' : undefined}
            />
            <MaintenanceDetails online={online}/>
            <AboutSettings identity={identity} active={currentId === 'updates'} online={online}/>
          </SettingsPanel>
        )}
      </div>
    </div>
    </div>
    </div>
  </main>;
}
