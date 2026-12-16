import { useState } from 'react';
import { agentModules } from '../../../packages/domain/agent-capabilities';
import type { Snapshot } from '../../../packages/domain/contracts';
import { applySkillProposal, editMode, proposeSkillRule, workspaceSkills, type EditMode, type SkillDesign, type WorkspaceSkill } from '../../../packages/domain/workspace-skills';
import { CalendarDays, CheckSquare2, ContentIcon, Device, Folder, Home, Inbox, Link2, Settings2, Shield, UserRound, Users } from './icons';
import './workspace-skills.css';

const icons = { calendar: CalendarDays, tasks: CheckSquare2, inbox: Inbox, projects: Folder,
  content: ContentIcon, contacts: Users, home: Home, profile: UserRound, settings: Settings2, browser: Link2, computer: Device };
const names = { off: 'Off', read: 'Read Only', inherit: 'Use Agent Default', automatic: 'Automatic', ask: 'Ask First' };
export function SkillLabel({ id }: { id: WorkspaceSkill }) {
  const Icon = icons[id];
  return <span className="skill-label"><span aria-hidden="true"><Icon size={19}/></span><span><strong>{workspaceSkills[id][0]}</strong>
    <small>{workspaceSkills[id][1]}</small></span></span>;
}
export function skillSummary(value: SkillDesign, id: WorkspaceSkill) {
  return value.access?.[id] === 'edit' ? 'Read & Edit · ' + names[editMode(value.editRules, id)] :
    value.access?.[id] === 'read' ? names.read : names.off;
}

export function SharedSkills({ snapshot, edit }: { snapshot: Snapshot; edit?: (id: string) => void }) {
  const [agent, setAgent] = useState('');
  const agents = snapshot.records?.agent.filter(a => !a.value.archived) ?? [];
  const current = agents.find(a => a.id === agent);
  return <section className="card shared-skills">
    <h2>Workspace Skills</h2><p>Each agent has its own access. Choose someone to review their assignments.</p>
    <div className="skill-filter"><label>Agent<select value={current?.id ?? ''} onChange={e => setAgent(e.target.value)}>
      <option value="">All Agents</option>{agents.map(a => <option key={a.id} value={a.id}>{a.value.name} · {a.value.position}</option>)}
    </select></label>{current && edit && <button type="button" onClick={() => edit(current.id)}>Edit Skills</button>}</div>
    <div className="skill-library-grid">{agentModules.map(id => {
      const assigned = agents.filter(a => a.value.access?.[id]);
      return <div className="shared-skill" key={id}><SkillLabel id={id}/>
        {current ? <span>{skillSummary(current.value, id)}</span> : <details>
          <summary>{assigned.length} Assigned</summary>
          {assigned.length ? assigned.map(a => <p key={a.id}><strong>{a.value.name}</strong> · {skillSummary(a.value, id)}</p>) : <p>Choose an agent to assign this skill.</p>}
        </details>}</div>;
    })}</div>
    <p>Installed shows the OpenClaw main agent’s inventory. Installation alone gives these agents no access.</p>
  </section>;
}

export function RuleReview({ value, change, disabled }: { value: SkillDesign; change: (next: SkillDesign) => void; disabled?: boolean }) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const proposal = proposeSkillRule(text, true, value.access ?? {});
  const example = agentModules.find(id => value.access?.[id] === 'edit');
  const assigned = agentModules.find(id => value.access?.[id]);
  const suggested = example ? 'Ask before editing ' + example : assigned ? 'Turn off ' + assigned : '';
  if (!assigned) return null;
  return <div className="rule-review">
    <label>Describe A Rule<input type="text" autoComplete="off" value={text} maxLength={160} placeholder={suggested}
      onChange={e => { setText(e.target.value); setMessage(''); }} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}/></label>
    {proposal ? <div className="rule-preview" role="status"><p><strong>{workspaceSkills[proposal.id][0]}</strong> · {skillSummary(value, proposal.id)} → {names[proposal.change]}</p>
      <button type="button" disabled={disabled} onClick={() => {
        change(applySkillProposal(value, proposal)); setText(''); setMessage('Rule added to this draft. Review it before saving.');
      }}>Add To Draft</button></div> : text.trim() ? <p role="status">I can only change one assigned skill here. Try “{suggested}”. No rule added.</p> : message && <p role="status">{message}</p>}
    <small>Use one skill name. Try “Turn off {assigned}”{example ? `, “Make ${example} read only” or “Use automatic for ${example}”` : ''}. Conditions and exceptions need a separate review.</small>
  </div>;
}

export function RuleModes({ value, change }: { value: SkillDesign; change: (next: SkillDesign) => void }) {
  const defaults = value.editRules?.default ?? 'automatic';
  const editable = agentModules.filter(id => value.access?.[id] === 'edit');
  return <section className="rule-modes">
    <label><span><Shield size={18}/> Default For Edits</span>
      <select value={defaults} onChange={e => change({ ...value, editRules: { default: e.target.value as EditMode, skills: value.editRules?.skills ?? {} } })}>
        <option value="automatic">Automatic Within Existing Limits</option><option value="ask">Ask First</option>
      </select></label>
    <p>Ask First holds team edits for you. Automatic follows workspace limits. Assignments and protected actions still require review. Direct chats stay read-only.</p>
    {editable.map(id => <label className="rule-mode" key={id}>{workspaceSkills[id][0]}
      <select aria-label={workspaceSkills[id][0] + ' edit rule'} value={value.editRules?.skills[id] ?? 'inherit'}
        onChange={e => change(applySkillProposal(value, { id, change: e.target.value as EditMode | 'inherit' }))}>
        <option value="inherit">Default · {names[defaults]}</option><option value="ask">Ask First</option><option value="automatic">Automatic</option>
      </select></label>)}
    <RuleReview value={value} change={change}/>
    {!!Object.keys(value.access ?? {}).length && <details className="rule-off">
      <summary>Turn Off All Workspace Skills</summary>
      <p>Remove all assigned access in this draft, including any browser or computer access. Saving also restricts work in progress. Existing review preferences are kept.</p>
      <button type="button" onClick={() => change({ access: {} })}>Remove Access In Draft</button>
    </details>}
  </section>;
}
