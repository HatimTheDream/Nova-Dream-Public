import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, request } from './api';
import { teamRolesSchema, type SaveRoles, type TeamRoles } from '../../../packages/domain/team-roles';
import type { HubAgent, HubMember } from '../../../packages/domain/agent-hub';
import type { Snapshot } from '../../../packages/domain/contracts';
import { CalendarDays, Check, ContentIcon, Folder, Home, Link2, MailOpen, Research, Settings2, Sparkles, Target, UserRound } from './icons';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { ownerProfile } from './assistant-people';
import { Dialog } from './ui';
import { TeamChartNavigation } from './TeamChartNavigation';
import { chartStatus, chartWork, matchedMember, roles, suggestRoles, validMatches, type Matches, type RoleId, type TeamChartView } from './team-chart';
import { hubConversation } from './hub-conversation';
import { HubExchange, HubFlow } from './HubExchange';
import './team-chart.css';

type Props = {
  saved?: TeamRoles;
  onSaved?: (roles: TeamRoles) => void;
  links?: import('../../../packages/domain/hub-exchanges').HubLinks;
  meetings?: import('../../../packages/domain/hub-meetings').HubMeetingState;
  roster: HubMember[];
  agents: HubAgent[];
  snapshot: Snapshot;
  stale: boolean;
  view: TeamChartView;
  change: (next: TeamChartView) => void;
  profile: (member: HubMember, button: HTMLButtonElement) => void;
  openPlan: (id: string, attemptId: string) => void;
  openTeam?: (id: string) => void;
  chat?: (agentId: string, revision: number) => void;
  openMeeting: (id: string) => void;
  list: () => void;
};

const symbols = { nova: Sparkles, planner: CalendarDays, coach: Target, communications: MailOpen,
  admin: Home, research: Research, creator: ContentIcon, engineer: Settings2 };


function MatchRoles({ roster, stale, matches, close, saved, onSaved }: Pick<Props, 'roster' | 'stale' | 'saved' | 'onSaved'> & {
  matches?: Matches; close: () => void;
}) {
  const [pending, setPending] = useState(() => matches ?? suggestRoles(roster));
  const [original, setOriginal] = useState(saved);
  const [linkAssistant, setLinkAssistant] = useState(!!saved?.useAsAssistant);
  const lead = matchedMember(roster, pending.nova);
  const [fault, report] = useState(''), [busy, setBusy] = useState(false);
  const command = useRef<SaveRoles | undefined>(undefined);
  const changed = original?.revision !== saved?.revision || original?.epoch !== saved?.epoch;
  async function apply() {
    if (!saved || changed || !valid || busy || stale) return;
    const input = command.current ??= {
      epoch: saved.epoch, requestId: crypto.randomUUID(), expectedRevision: saved.revision, matches: pending,
      ...(linkAssistant && lead ? { useAsAssistant: true } : {}),
    };
    setBusy(true);
    report('');
    try {
      const result = await request<{ revision: number; current: TeamRoles }>('agents/hub/roles', input);
      const current = teamRolesSchema.parse(result.current);
      if (current.epoch !== input.epoch || result.revision !== input.expectedRevision + 1 || current.revision < result.revision)
        throw Error('Unexpected chart response');
      onSaved?.(current);
      if (current.revision === result.revision) close();
      else report('Saved earlier. A newer chart is available.');
    } catch (error) {
      report(error instanceof ApiError ? error.message : 'Save not confirmed. Retry to check the same request.');
    } finally { setBusy(false); }
  }
  const duplicateNames = new Set<string>(), names = new Set<string>();
  for (const person of roster) {
    if (names.has(person.name)) duplicateNames.add(person.name);
    names.add(person.name);
  }
  const valid = validMatches(roster, pending) &&
    !Object.values(pending).some(item => matchedMember(roster, item)?.archived);
  return <Dialog title="Match Roles" close={() => { if (!busy) close(); }}>
    <div className="chart-matches">
      <p>{matches ? 'Matches sync across your devices.' : 'Check the suggested matches before saving.'} Permissions stay the same.</p>
      {roles.map(role => {
        const original = pending[role.id], member = matchedMember(roster, original);
        const Icon = symbols[role.id];
        return <label key={role.id}>
          <span className="match-face" aria-hidden="true">{member ?
            <SquareLynx appearance={member.appearance} size="icon" accessibility={{ mode: 'decorative' }}/> :
            <Icon size={19}/>}</span>
          <span>{role.title}</span>
          <select disabled={busy || changed} value={member?.id ?? (original ? 'missing' : '')} onChange={event => {
            command.current = undefined; report('');
            const chosen = roster.find(person => person.id === event.target.value);
            if (role.id === 'nova') setLinkAssistant(false);
            const next = { ...pending };
            if (chosen) next[role.id] = { id: chosen.id, revision: chosen.revision };
            else delete next[role.id];
            setPending(next);
          }}>
            <option value="">Unlinked</option>
            {original && !member && <option value="missing" disabled>Profile changed · choose again</option>}
            {roster.map(person => <option key={person.id} value={person.id}
              disabled={person.archived || Object.entries(pending).some(([id, match]) => role.id !== id && match.id === person.id)}>
              {person.name}{person.archived ? ' · Archived' : ''}{duplicateNames.has(person.name) ? ' · ' + (person.position || 'No position') + ' · ' + person.id : ''}
            </option>)}
          </select>
        </label>;
      })}
      {lead && !lead.archived && <div className="chart-assistant-option">
        <label><input type="checkbox" checked={linkAssistant} disabled={changed || busy} onChange={event => {
          command.current = undefined; report(''); setLinkAssistant(event.target.checked);
        }}/><strong>Use {lead.name} As Assistant</strong></label>
        <p>Chat and voice will use this profile’s purpose, instructions and limits, plus each matched specialist’s name and role. Your chats and permissions stay the same.</p>
      </div>}
      {!valid && <p role="alert">A profile changed. Check the affected role before continuing.</p>}
      {!saved && <p role="status">Waiting for saved roles. Reconnect to edit.</p>}
      {changed && saved && <p role="alert">Matches changed on another screen. <button disabled={busy} onClick={() => {
        setOriginal(saved); setPending(saved.matches); setLinkAssistant(!!saved.useAsAssistant); command.current = undefined; report('');
      }}>Review Latest</button></p>}
      {!!fault && !changed && <p role="alert">{fault}</p>}
      <div className="button-row"><button disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={stale || busy || changed || !saved || !valid} onClick={() => void apply()}>
          <Check size={16}/>{busy ? 'Saving…' : !changed && fault && command.current ? 'Retry Save' : 'Save Matches'}</button></div>
    </div>
  </Dialog>;
}

export function TeamChart({ saved, onSaved, links, meetings, roster, agents, snapshot, stale, view, change, profile, chat, openPlan, openTeam, openMeeting, list }: Props) {
  const navigation = useContext(TeamChartNavigation);
  const [matching, setMatching] = useState(false);
  const [expanded, expand] = useState<RoleId>();
  const chart = useRef<HTMLDivElement>(null);
  const projects = snapshot.projects.filter(project => !snapshot.projectOrganization?.some(item => item.projectId === project.id && item.deleted));
  const project = projects.find(project => project.id === view.project);
  const missing = !!view.project && !project;
  const assignments = snapshot.records?.assignment;
  const currentRoles = saved?.epoch === snapshot.epoch ? saved : undefined;
  const matches = currentRoles ? currentRoles.revision ? currentRoles.matches : undefined : view.matches;
  const seats = roles.map(role => {
    const binding = matches?.[role.id];
    const member = matchedMember(roster, binding);
    const detail = agents.find(agent => agent.id === member?.id && agent.revision === member?.revision);
    const details = member && chartWork(member, assignments, view.project, detail);
    const participant = !missing && !stale && !!details?.participates;
    const work = !missing && !stale && !member?.team && (!project || participant) ? details?.work : undefined;
    const state = !member ? (binding ? 'Check match' : 'Unlinked') : stale ? 'Unknown' : chartStatus(member, detail);
    return { role, member, state, work, participant };
  });
  const exchange = !missing && !stale ? hubConversation({ snapshot, members: seats.flatMap(s => s.member ? [s.member] : []),
    links, meetings, evidence: navigation?.evidence, project: view.project }) : undefined;
  const indexOf = (id: string) => seats.findIndex(s => s.member?.id === id);
  const pair = [exchange?.focus?.speaker.id, exchange?.previous?.speaker.id];
  type Seat = typeof seats[number];
  const count = seats.filter(seat => seat.participant).length;
  const linked = seats.filter(seat => seat.member).length;
  const review = seats.find(seat => seat.work?.kind === 'review') ??
    seats.find(seat => seat.work?.kind === 'active' && seat.state === 'Needs approval');
  const selected = seats.find(seat => seat.role.id === view.focus) ??
    review ?? seats.find(seat => seat.participant) ??
    seats.find(seat => seat.member) ?? seats[0];
  const { member, work } = selected;
  const first = seats[0];
  const design = member && snapshot.records?.agent.find(agent => agent.id === member.id && agent.revision === member.revision);
  const conversation = !view.project && !stale && member?.team?.conversationId;
  const summary = stale ? 'Reconnecting' : missing ? 'Project unavailable' : project
    ? assignments ? count + ' of 8 on this project' : 'Assignments unavailable'
    : linked + ' of 8 roles linked';
  // Return to the exact role after the existing Work editor gives control back.
  useLayoutEffect(() => {
    if (view.focus) chart.current?.querySelector<HTMLElement>('[data-seat="' + view.focus + '"]')?.focus({ preventScroll: false });
  }, []);
  function portrait({ member, participant, role }: Seat) {
    const Icon = symbols[role.id];
    return <span className="chart-portrait" aria-hidden="true">
      {member ? <SquareLynx appearance={member.appearance} size="roster" accessibility={{ mode: 'decorative' }}/> : <Icon size={24}/>}
      {participant && <span className="chart-badge"><Folder size={14}/></span>}
    </span>;
  }
  function select(id: RoleId) {
    change({ ...view, focus: id });
    expand(expanded === id ? undefined : id);
    if (!matches?.[id] && roster.length && !stale) setMatching(true);
  }
  function seat(item: Seat) {
    const { role, state, member, work, participant } = item;
    const lead = role.id === 'nova';
    const last = member && exchange?.latest.get(member.id);
    const showName = !lead || (member && member.name !== 'Nova');
    const title = !stale && !view.project && member?.team ? member.team.title :
      work && (work.kind !== 'result' || member?.status === 'failed') ? work.title : '';
    return <button key={role.id} type="button" className="chart-seat" data-seat={role.id}
      data-speaking={!!member && !!exchange?.focus?.live && pair.includes(member.id)} data-project={participant} aria-pressed={selected === item} onClick={() => select(role.id)}>
      {portrait(item)}
      <span className="chart-name"><strong>{role.label}</strong>
        <span>{lead ? (showName ? member?.name + ' · ' : '') + role.title : member?.name}</span>
      </span>
      {participant && <span className="sr-only">On this project</span>}
      <span className="chart-status" data-status={stale ? 'unknown' : member?.status}>
        <span>{member?.archived ? 'Archived · ' : ''}{state}</span>
        {title && <span className="chart-title">{title}</span>}
      </span>
      {last && !pair.includes(last.speaker.id) && <span className="chart-quote" dir="auto">{last.text.slice(0, 105)}{last.text.length > 105 && '…'}</span>}
    </button>;
  }
  function openSeatWork(item: Seat) {
    const target = item.work;
    if (!target?.attemptId) return;
    change({ ...view, focus: item.role.id });
    if (target.meetingId) openMeeting(target.meetingId);
    else openPlan(target.assignmentId, target.attemptId);
  }
  const primary = work?.attemptId ? <button className="primary" onClick={() => openSeatWork(selected)}>
    {work.meetingId ? 'Open meeting' : work.kind === 'review' ? 'Review work' : work.kind === 'active' ? 'Open work' : 'View attempt'}
  </button>
    : conversation && openTeam ? <button className="primary" onClick={() => openTeam(conversation)}>Open conversation</button> : null;
  const ownerLook = ownerProfile(snapshot)?.appearance;
  const chief = first.member;
  const assistantReady = !stale && !!chief && !chief.archived && currentRoles?.useAsAssistant &&
    snapshot.teamRoles?.revision === currentRoles.revision &&
    snapshot.records?.agent.some(row => row.id === chief.id && row.revision === chief.revision && !row.value.archived);
  const isLead = !!member && selected.role.id === 'nova' && !!currentRoles?.useAsAssistant;
  const message = member && chat && !member.archived && <button className={primary ? undefined : 'primary'}
    disabled={stale || !design || isLead && snapshot.teamRoles?.revision !== currentRoles?.revision}
    onClick={() => chat(member.id, member.revision)}>{isLead ? 'Open Assistant' : 'Chat'}</button>;
  const inspect = member && <button disabled={stale || !design} onClick={event => profile(member, event.currentTarget)}>Profile</button>;
  return <div className="team-chart" ref={chart} role="region" aria-label="Team chart">
    <div className="chart-tools">
      {navigation?.back && <button onClick={navigation.back}>Back to project</button>}
      <span className="chart-summary" role="status">{summary}</span>
      <label className="chart-project" data-filtered={!!view.project}>
        <Folder size={17}/><select aria-label="Project focus" value={view.project ?? ''}
          onChange={event => change({ ...view, project: event.target.value || undefined, focus: selected.role.id })}>
          <option value="">Whole team</option>
          {missing && <option disabled value={view.project}>Project unavailable</option>}
          {projects.map(row => <option value={row.id} key={row.id}>{row.value.name}</option>)}
        </select>
      </label>
      <button className="chart-match" disabled={stale || !roster.length} onClick={() => setMatching(true)}><Link2 size={16}/>Match roles</button>
    </div>
    {exchange?.focus && <HubExchange conversation={exchange} openTeam={openTeam} openMeeting={openMeeting}
      select={id => { const seat = seats[indexOf(id)]; if (seat) { select(seat.role.id); chart.current?.querySelector<HTMLElement>('[data-seat="' + seat.role.id + '"]')?.focus(); } }}/>}
    <div className="chart-tree">
      <span className="chart-owner">{ownerLook
          ? <SquareLynx size="icon" appearance={ownerLook} accessibility={{ mode: 'decorative' }}/>
          : <UserRound size={16}/>}You</span>
      <div className="chart-chief">
        {seat(first)}
        {!review && assistantReady && chief && chat && <button type="button" className="primary chart-review"
          aria-label={'Chat With ' + chief.name} onClick={() => chat(chief.id, chief.revision)}>Chat</button>}
        {review && <button className="primary chart-review" onClick={() => openSeatWork(review)}
          aria-label={'Open review · ' + review.role.label + ' · ' + review.work?.title}>Open review</button>}
      </div>
      <div className="chart-leads">
        <svg className="chart-branches" viewBox="0 0 1400 64" preserveAspectRatio="none" aria-hidden="true">
          {seats.slice(1).map(({ role, participant }, i) => {
            const x = 100 + 200 * i, start = 700 + (i - 3) * 9, y = 43 - Math.abs(i - 3) * 8;
            const sign = Math.sign(i - 3);
            return <g data-role={role.id} data-project={participant} key={role.id}>
              <path vectorEffect="non-scaling-stroke" d={sign
                ? 'M' + start + ' 0 V' + (y - 10) + ' q0 10 ' + (10 * sign) + ' 10 H' + (x - 10 * sign) + ' q' + (10 * sign) + ' 0 ' + (10 * sign) + ' 10 V64'
                : 'M700 0V64'}/>
            </g>;
          })}
          {exchange?.flow && <HubFlow key={exchange.focus.id} from={indexOf(exchange.flow.from)} to={indexOf(exchange.flow.to)}/>}
        </svg>
        {seats.slice(1).map(item => <div className="chart-branch" key={item.role.id}>
          {seat(item)}
          {expanded === item.role.id && selected === item && item.member &&
            <div className="chart-actions chart-inline">{inspect}{message}{primary}</div>}
        </div>)}
      </div>
    </div>
    <section className="chart-detail" data-role={selected.role.id} aria-label="Selected role">
      <div className="chart-identity">
        {portrait(selected)}
        <div><small>{selected.role.title}</small><strong>{member?.name ?? selected.state}</strong></div>
      </div>
      <div className="chart-description">
        {member ? <>
          <strong>{stale ? 'Status unavailable' : work?.title || selected.state}</strong>
          <span>{stale ? 'Checking the last known team. Work links will return after reconnection.'
            : project && !work ? selected.participant ? 'Assigned to this project.' : 'No matching assignment in this project.'
            : member.status === 'idle' && design?.value.purpose ? design.value.purpose : member.reason}</span>
        </> : <span>{roster.length ? 'Choose a saved profile in Match roles. Unlinked agents stay in the list.' : 'Create an agent, then match its profile to a role.'}</span>}
      </div>
      <div className="chart-actions">
        {inspect}
        {message}
        {primary}
        {!member && <button onClick={list}>View list</button>}
      </div>
    </section>
    {linked < roster.length && <button className="chart-unlinked" onClick={list}>View all {roster.length} saved profiles</button>}
    {matching && <MatchRoles key={snapshot.epoch} saved={currentRoles} matches={matches} roster={roster} stale={stale}
      onSaved={onSaved} close={() => setMatching(false)}/>}
  </div>;
}
