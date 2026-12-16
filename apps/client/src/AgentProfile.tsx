import { useState, type ReactNode } from 'react';
import type { HubAgent, HubMember } from '../../../packages/domain/agent-hub';
import type { AgentDesign } from '../../../packages/domain/workspace-records';
import { agentModules } from '../../../packages/domain/agent-capabilities';
import { defaultAgentActivityPreferences, personalityLabels, type AgentActivityPreference, type AgentActivityPreferences } from '../../../packages/domain/agent-activity';
import { workspaceSkills } from '../../../packages/domain/workspace-skills';
import { Dialog } from './ui';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { PersonalityDialog } from './nova/hub/Headquarters';
import { CalendarDays, Clock3, Settings2, Sparkles, UserRound } from './icons';
import { reviewSkills } from '../../../packages/domain/review-skills';
import { taskHelpLabel } from './TaskHelpSettings';
import { HostSchedulesPanel } from './HostSchedulesPanel';
import { SkillLabel, skillSummary } from './WorkspaceSkills';

const views = [['Overview', UserRound], ['Skills', Sparkles], ['Schedule', CalendarDays], ['Settings', Settings2]] as const;
type View = typeof views[number][0];
type Props = {
  editingDesign?: boolean; member: HubMember; current?: HubAgent; design?: AgentDesign; preference?: AgentActivityPreference; activityAvailable: boolean;
  draftKey: string; navigationScope: string; busy: boolean; error: string; status: string; close: () => void;
  save: (v: AgentActivityPreferences, revision: number) => Promise<boolean>;
  edit: (id: string, section?: 'skills') => void; manage: (v: 'skills' | 'routines') => void;
  routine: (id: string) => void; chat?: () => void; assign: () => void; children: ReactNode; office: ReactNode;
};
function routineTime(r: HubAgent['routines'][number]) {
  if (r.attention) return 'Needs Review · ' + r.attention;
  if (r.nextAt == null) return 'No Next Run';
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: r.timezone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(r.nextAt));
  } catch { return 'Check Time Zone'; }
}

export function AgentProfile({ editingDesign, member, design, current, preference, activityAvailable, busy, error, draftKey, navigationScope,
  save, status, close, edit, manage, routine, chat, assign, children, office }: Props) {
  const [view, setView] = useState<View>('Overview');
  const [personality, setPersonality] = useState(false);
  const [available, setAvailable] = useState(false);
  const assigned = agentModules.filter(id => design?.access?.[id]);
  const prefs = preference?.value ?? defaultAgentActivityPreferences();
  const canManage = !!design && !member.archived;
  const runs = current?.routines.slice().sort((a, b) => Number(!!b.attention) - Number(!!a.attention)
    || (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
  const initiative = prefs.initiative === 'on-request' ? 'On Request' : 'Proactive';
  if (editingDesign) return null;
  if (personality) return <PersonalityDialog name={member.name} navigationScope={navigationScope} draftKey={draftKey}
    value={prefs} revision={preference?.revision ?? 0} attempts={preference?.conversationsToday ?? 0} nextAt={preference?.nextConversationAt ?? null}
    busy={busy} error={error} close={() => setPersonality(false)} save={save}/>;
  return <Dialog title={member.name} close={close}>
    <div className="agent-profile">
      <div className="agent-signature">
        <SquareLynx appearance={member.appearance} size="roster" accessibility={{mode:'decorative'}}/>
        <div><strong>{member.position}</strong><p>{status}{activityAvailable && ' · ' + initiative}</p>
          {design && <small>{assigned.length} Assigned {assigned.length === 1 ? 'Skill' : 'Skills'}{runs ? ' · ' + runs.length + (runs.length === 1 ? ' Routine' : ' Routines') : ''}</small>}
        </div>
      </div>
      <nav className="profile-switch" aria-label="Agent profile">{views.map(([label, Icon]) => <button type="button" key={label}
        aria-pressed={view === label} onClick={() => setView(label)}><Icon size={17}/>{label}</button>)}</nav>
      {!design && <p role="status">Refresh to see the current design and saved permissions.</p>}
      {view === 'Overview' && <>
        {design?.purpose && <p>{design.purpose}</p>}
        <div className="button-row">{chat && <button id={'direct-chat-hub-' + member.id} disabled={!canManage} onClick={chat}>Chat</button>}
          <button className="primary" disabled={!canManage} onClick={assign}>Assign Work</button>
          <button disabled={!design} onClick={() => edit(member.id)}>Edit Agent</button></div>
        {children}
      </>}
      {view === 'Skills' && design && <>
        <div className="button-row"><button className="primary" disabled={!canManage} onClick={() => edit(member.id, 'skills')}>Edit Skills &amp; Rules</button>
          <button onClick={() => manage('skills')}>Skill Library</button></div>
        <p>These permissions apply to new work. Ongoing work can lose access but can’t gain more.</p>
        {!assigned.length && <p>No workspace skills assigned.</p>}
        {assigned.map(id => <div className="shared-skill" key={id}><SkillLabel id={id}/><span>{skillSummary(design, id)}
          {current?.usedSkills?.includes(id) && <small>Used In An Assignment</small>}</span></div>)}
        {assigned.length < agentModules.length && <details open={available} onToggle={e => setAvailable(e.currentTarget.open)}>
          <summary>Available To Assign · {agentModules.length - assigned.length}</summary>
          <p>{agentModules.filter(id => !design.access?.[id]).map(id => workspaceSkills[id][0]).join(' · ')}</p>
        </details>}
        <small>Usage shows completed assignment edits. Reads and installations are excluded.</small>
        {activityAvailable && design.access?.tasks && prefs.taskHelp!=='off' && <div className="profile-personality">
          <strong>Second Opinions</strong>
          <p>{prefs.secondOpinion?(prefs.secondOpinion.skills.map(k=>reviewSkills[k].name).join(' · ')||'Lead Only'):'Off · Pairs Only'}</p>
          {prefs.secondOpinion && <small>{prefs.secondOpinion.when==='complex'&&prefs.initiative==='proactive'&&['lead','support','either'].includes(prefs.taskHelp??'')?'Also For Complex Tasks':'When You Ask'} · Up To {prefs.secondOpinion.limit} In 24 Hours</small>}
          <button disabled={!canManage||busy} onClick={()=>setPersonality(true)}>Edit Review Skills</button>
        </div>}
      </>}
      {view === 'Schedule' && <>
        {runs ? runs.length ? runs.map(r => <button className="profile-run" key={r.id} onClick={() => routine(r.id)}>
          <Clock3 size={20}/><span><strong>{r.name}</strong><small>{routineTime(r)}</small></span></button>) : <p>No saved Nova routines for this agent.</p>
          : <p role="status">Checking saved routines…</p>}
        {canManage && <HostSchedulesPanel key={member.id} agentId={member.id}/>}
        <div className="button-row"><button onClick={() => manage('routines')}>Manage Routines</button></div>
      </>}
      {view === 'Settings' && <>
        {activityAvailable ? <div className="profile-personality"><strong>{personalityLabels[prefs.personality]}</strong>
          {prefs.traits && <p>{prefs.traits}</p>}
          <p>{initiative} · {prefs.sleep === 'after-work' ? 'Sleep After Work' : prefs.sleep === 'awake' ? 'Awake' : 'Asleep'}</p>
          {prefs.initiative === 'proactive' && <small>At most {prefs.dailyLimit} conversations per day, {prefs.intervalMinutes} minutes apart.</small>}
          <small>Task Help · {design?.access?.tasks ? taskHelpLabel(prefs) : 'Requires Tasks Access'}</small>
          <button onClick={() => setPersonality(true)} disabled={!canManage || busy}>Personality &amp; Initiative</button>
        </div> : <p>Personality settings are unavailable until the hub reconnects.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="button-row"><button disabled={!design} onClick={() => edit(member.id)}>Edit Agent</button>
          <button disabled={!canManage} onClick={() => edit(member.id, 'skills')}>Permissions &amp; Rules</button></div>
        {office}
      </>}
    </div>
  </Dialog>;
}
