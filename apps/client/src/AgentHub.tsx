import { readPreparedView } from './prepared-views';
import { LoadingRing } from './ModuleLoading';
import { useEffect, useRef, useState } from 'react';
import type { HubAgent, HubMember, HubState } from '../../../packages/domain/agent-hub';
import { deskAvailable, roomTemplates, roomFurniture, furnitureChoices, type FurnitureKind, type HubLayout, type HubRoom, type RoomTemplate } from '../../../packages/domain/hub-layout';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { ApiError, readLocal, request, saveLocal } from './api';
import { retainedWindowId } from './useWorkspace';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { AssignmentReview } from './AssignmentReview';
import { ComposerMenu } from './ComposerMenu';
import { Dialog } from './ui';
import { Plus, Search, MoreHorizontal, X } from './icons';
import './agent-hub.css';
import './agents-workspace.css';
import { agentDraftScope, agentLocalSlot, registerAgentDraftNavigation } from './agent-workspace-navigation';
import { HubTaskReviews } from './HubTaskReviews';
import { HubMeetingPanel } from './HubMeetingPanel';
import type { HubMeetingState } from '../../../packages/domain/hub-meetings';
import { reconcileMeetings } from '../../../packages/domain/hub-exchanges';
import { Headquarters } from './nova/hub/Headquarters';
import { AgentProfile } from './AgentProfile';
import { TeamChart } from './TeamChart';
import type { TeamChartView } from './team-chart';
import { useHubMeetingControls } from './nova/hub/useHubMeetingControls';
import type { AgentActivityPreference, AgentActivityEvent } from '../../../packages/domain/agent-activity';

type Actions = { openChat?: (agentId: string, revision: number) => void; openWork?: (conversationId: string) => void; assignWork: (agentId: string) => void; openAgent: (id?: string, section?: 'skills') => void; openPlan: (id: string, attemptId?: string) => void; openRoutine: (id: string) => void; openContent: (id: string) => void; editTask: (task: Entity<Task>) => void };
type Presentation = 'team' | 'hub' | 'chart';
type Props = Actions & { refreshRoles?: () => Promise<void>; editingDesign?: boolean; snapshot: Snapshot; presentation: Presentation; setPresentation: (view: Presentation) => boolean; chartView: TeamChartView; changeChart: (view: TeamChartView) => void; manage: (view: 'assignment' | 'routines' | 'skills') => void; unfinished: string[]; openSettings?: () => void };
type LayoutAction = { type: 'furnish-room'; roomId: string; slot: string; furniture: FurnitureKind } | { type: 'add-room'; template: Exclude<RoomTemplate, 'commons'>; name: string } | { type: 'rename-room'; roomId: string; name: string } | { type: 'place-agent'; agentId: string; roomId: string; desk: number };
type LayoutCommand = { requestId: string; epoch: string; expectedRevision: number; action: LayoutAction };
type TeamView = { query: string; archived: boolean; searchOpen: boolean };
type RoomForm = { id?: string; name: string; template: Exclude<RoomTemplate, 'commons'> };
type DiscussionView = { open: boolean; id?: string };
const browserStorage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) };
const teamViewValue = (value: unknown): value is TeamView => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => ['query', 'archived', 'searchOpen'].includes(key)) && typeof (value as TeamView).query === 'string' && typeof (value as TeamView).archived === 'boolean' && typeof (value as TeamView).searchOpen === 'boolean';
const roomFormValue = (value: unknown): value is RoomForm | null => value === null || !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => ['id', 'name', 'template'].includes(key)) && ((value as RoomForm).id === undefined || typeof (value as RoomForm).id === 'string') && typeof (value as RoomForm).name === 'string' && ['private', 'studio', 'meeting', 'boardroom'].includes((value as RoomForm).template);
const discussionValue = (value: unknown): value is DiscussionView => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => ['open', 'id'].includes(key)) && typeof (value as DiscussionView).open === 'boolean' && ((value as DiscussionView).id === undefined || typeof (value as DiscussionView).id === 'string');
const statusLabel = (member: HubMember) => ({ working: 'Working', 'waiting-owner': 'Needs review', 'waiting-provider': 'Waiting for worker', failed: 'Failed', idle: 'Ready', offline: 'Offline' })[member.status];
export default function AgentHub({ editingDesign, refreshRoles, snapshot, presentation, setPresentation, chartView, changeChart, manage, unfinished, openSettings, ...actions }: Props) {
  const inChart = presentation === 'chart';
  const chat = (id: string) => { const saved = snapshot.records?.agent.find(row => row.id === id); if (saved && !saved.value.archived) actions.openChat?.(saved.id, saved.revision); };
  const key = `e3:hub:${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}`;
  const navigationScope = agentDraftScope(snapshot.epoch, snapshot.deviceId, retainedWindowId);
  const [kept] = useState(() => ({
    selected: agentLocalSlot(browserStorage, key + ':selected', (value: unknown): value is string | null => value === null || typeof value === 'string', null),
    view: agentLocalSlot(browserStorage, key + ':view', teamViewValue, { query: '', archived: false, searchOpen: false }),
    room: agentLocalSlot(browserStorage, key + ':room-form', roomFormValue, null),
    discussion: agentLocalSlot(browserStorage, key + ':discussion', discussionValue, { open: false }),
    profile: agentLocalSlot(browserStorage, key + ':profile-open', (value: unknown): value is boolean => typeof value === 'boolean', false),
  }));
  const unreadable = Object.values(kept).map(item => item.error).find(Boolean) ?? '';
  const [storageError, setStorageError] = useState(unreadable);
  const [state, setState] = useState<HubState | undefined>(() => readPreparedView(snapshot, 'agents/hub?archived=false')), [error, setError] = useState(''), [readError, setReadError] = useState(''), [selected, setSelected] = useState<string | undefined>(() => kept.selected.initial ?? undefined);
  const [query, setQuery] = useState(kept.view.initial.query), [archived, setArchived] = useState(kept.view.initial.archived), [revision, reload] = useState(0), [detail, setDetail] = useState<string>();
  const [reviewsOpen,showReviews]=useState(false);
  const [verifiedRoster, setVerifiedRoster] = useState(false);
  const rolesReady = (state?.teamRoles?.revision ?? 0) === (snapshot.teamRoles?.revision ?? 0) &&
    (!state?.teamRoles || state.teamRoles.epoch === snapshot.epoch);
  const archivedRoster = !inChart && archived;
  const [searchOpen, setSearchOpen] = useState(kept.view.initial.searchOpen);
  const searchTrigger = useRef<HTMLButtonElement>(null), searchField = useRef<HTMLInputElement>(null);
  const closeSearch = () => { setSearchOpen(false); searchTrigger.current?.focus({ preventScroll: true }); };
  useEffect(() => { if (searchOpen && !inChart) searchField.current?.focus(); }, [searchOpen, inChart]);
  const [meetings,setMeetings]=useState<HubMeetingState>(),[meetingError,setMeetingError]=useState(''),[meetingOpen,setMeetingOpen]=useState(kept.discussion.initial.open),[meetingTick,bumpMeeting]=useState(0);
  const [meetingId,setMeetingId]=useState<string | undefined>(kept.discussion.initial.id),[profileOpen,setProfileOpen]=useState(kept.profile.initial),[roomsOpen,setRoomsOpen]=useState(false);
  const [activityBusy,setActivityBusy]=useState(false),[activityError,setActivityError]=useState(''),[activityPending,setActivityPending]=useState<Record<string,unknown>|null>(()=>readLocal(key+':activity-pending')??null);
  const activityFlight=useRef(false),meetingControls=useHubMeetingControls(snapshot.epoch,key+':meeting-draft',()=>bumpMeeting(v=>v+1));
  const [roomForm, setRoomForm] = useState<RoomForm | undefined>(() => kept.room.initial ?? undefined);
  const [roomOpen, setRoomOpen] = useState(!!kept.room.initial), [roomNotice, setRoomNotice] = useState('');
  const [pending, setPending] = useState<LayoutCommand | undefined>(() => readLocal(key + ':pending')), [busy, setBusy] = useState(false);
  const confirmedLayout = useRef<{ command: LayoutCommand; layout: HubLayout } | undefined>(undefined);
  const mounted = useRef(true), flight = useRef(false), opener = useRef<HTMLElement | null>(null), closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const params = new URLSearchParams({ archived: String(archivedRoster), ...(selected ? { agentId: selected } : {}) });
        const next = await request<HubState>(`agents/hub?${params}`, undefined, controller.signal);
        if (!controller.signal.aborted) { setState(prior => prior?.teamRoles && next.teamRoles && prior.teamRoles.epoch === next.teamRoles.epoch &&
          prior.teamRoles.revision > next.teamRoles.revision ? { ...next, teamRoles: prior.teamRoles } : next);
          setVerifiedRoster(true); setReadError(''); }
      } catch (reason) { if (!controller.signal.aborted) { if (reason instanceof ApiError && reason.code === 'hub_agent') { setSelected(undefined); setVerifiedRoster(false); } else setReadError(reason instanceof Error ? reason.message : 'Your team could not load.'); } }
      finally { if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 4000); }
    };
    void poll(); return () => { controller.abort(); clearTimeout(timer); };
  }, [archivedRoster, selected, revision, snapshot.cursor]);
  useEffect(()=>{const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const value=await request<HubMeetingState>('agents/meetings',undefined,controller.signal);if(!controller.signal.aborted){setMeetings(prior => reconcileMeetings(prior, value));setMeetingError('');}}catch{if(!controller.signal.aborted)setMeetingError('Discussion status is reconnecting. The last saved gathering is shown.');}finally{if(!controller.signal.aborted)timer=setTimeout(()=>void poll(),1800);}};void poll();return()=>{controller.abort();clearTimeout(timer);};},[meetingTick,snapshot.epoch]);
  useEffect(() => { if (selected) closeButton.current?.focus(); }, [selected]);
  const retained = useRef({ selected, roomForm, query, archived, searchOpen, meetingOpen, meetingId, profileOpen });
  retained.current = { selected, roomForm, query, archived, searchOpen, meetingOpen, meetingId, profileOpen };
  const retain = () => {
    if (!mounted.current) return false;
    const current = retained.current;
    const results = [kept.selected.keep(current.selected ?? null), kept.room.keep(current.roomForm ?? null), kept.view.keep({ query: current.query, archived: current.archived, searchOpen: current.searchOpen }), kept.discussion.keep({ open: current.meetingOpen, id: current.meetingId }), kept.profile.keep(current.profileOpen)];
    const saved = results.every(Boolean);
    setStorageError(saved ? unreadable : 'Your current Team writing and view are kept in this window. Retry keeping them before leaving.');
    return saved;
  };
  useEffect(() => { retain(); }, [selected, roomForm, query, archived, searchOpen, meetingOpen, meetingId, profileOpen, key]);
  useEffect(() => registerAgentDraftNavigation(navigationScope, retain), [key]);
  const changeRoom = (next: RoomForm | undefined) => { retained.current.roomForm = next; setRoomForm(next); };
  const closeRoom = () => { if (!busy && retain()) setRoomOpen(false); };
  const openRoom = (next: RoomForm) => {
    if (!mounted.current || busy || pending) return false;
    if (kept.room.error) { setStorageError('The original room writing could not be read. Its bytes are kept; reopen this view before starting another room.'); return false; }
    if (retained.current.roomForm) {
      if (!retain()) return false;
      setRoomNotice(retained.current.roomForm.id !== next.id ? 'Your kept room writing is open. Save it or explicitly discard it before editing a different room.' : 'Your kept room writing is open.');
    } else { changeRoom(next); setRoomNotice(''); }
    setRoomOpen(true); return true;
  };
  const discardRoom = () => {
    if (!mounted.current || busy || pending) return;
    if (!kept.room.keep(null)) { setStorageError('Your kept room writing could not be cleared. It remains open.'); return; }
    changeRoom(undefined); setRoomOpen(false); setRoomNotice('');
  };
  const finishRoom = (command: LayoutCommand) => {
    const draft = retained.current.roomForm, action = command.action;
    const same = draft && (action.type === 'add-room' ? !draft.id && draft.name === action.name && draft.template === action.template
      : action.type === 'rename-room' && draft.id === action.roomId && draft.name === action.name);
    if (!same) return true;
    if (!kept.room.keep(null)) { setStorageError('The room was saved, but its kept writing could not be cleared. The proposal and original save remain available.'); return false; }
    changeRoom(undefined); setRoomOpen(false); setRoomNotice(''); return true;
  };
  useEffect(()=>{if(presentation==='hub'&&state&&!selected&&state.roster.length)setSelected(state.roster[0].id);},[presentation,!!state,selected]);
  const openDiscussion=(id?:string)=>{setMeetingId(id);setMeetingOpen(true);};
  const closeDiscussion=()=>{setMeetingOpen(false);};
  const selectDiscussion=(id?:string)=>{setMeetingId(id);};
  const changeActivity=async(input:Record<string,unknown>&{agentId:string;type:string},retryOriginal=false):Promise<boolean>=>{
    if(activityFlight.current||!state?.activity)return false;
    if (activityPending && !retryOriginal) {
      setActivityError('Check the original change in the hub before saving another preference.');
      return false;
    }
    const command=activityPending??{...input,requestId:crypto.randomUUID(),epoch:snapshot.epoch,expectedRevision:input.expectedRevision??state.activity.preferences.find(p=>p.agentId===input.agentId)?.revision??0};
    if(!saveLocal(key+':activity-pending',command)){setActivityError('Browser storage is unavailable. Your preferences are kept.');return false;}
    activityFlight.current=true;setActivityBusy(true);setActivityPending(command);setActivityError('');
    try{const result=await request<{preference:AgentActivityPreference;event?:AgentActivityEvent}>('agents/activity',command);saveLocal(key+':activity-pending',null);setActivityPending(null);setState(s=>s?.activity?{...s,activity:{...s.activity,preferences:[...s.activity.preferences.filter(p=>p.agentId!==result.preference.agentId),result.preference],events:result.event?[...s.activity.events,result.event].slice(-80):s.activity.events}}:s);reload(v=>v+1);return true;}
    catch(reason){setActivityError(reason instanceof Error?reason.message:'The preference change is unconfirmed.');if(reason instanceof ApiError&&reason.status!==undefined&&reason.status<500){saveLocal(key+':activity-pending',null);setActivityPending(null);reload(v=>v+1);}return false;}
    finally{activityFlight.current=false;setActivityBusy(false);}
  };
  const close = () => { setSelected(undefined); opener.current?.focus({ preventScroll: true }); };
  const pick = (member: HubMember, element: HTMLElement) => { opener.current = element; setSelected(member.id); };
  const openProfile = (displayed: HubMember, element: HTMLElement) => {
    if (!mounted.current || !state?.roster.some(member => member.id === displayed.id && member.revision === displayed.revision)) return;
    pick(displayed, element); setProfileOpen(true);
  };
  const settleConfirmedLayout = () => {
    const confirmed = confirmedLayout.current;
    if (!mounted.current || !confirmed) return false;
    if (confirmed.command.action.type !== 'furnish-room' && !finishRoom(confirmed.command)) return false;
    if (!saveLocal(key + ':pending', null)) { setStorageError('The room change is confirmed, but its original save marker could not be cleared. Retry keeping the confirmed change.'); return false; }
    confirmedLayout.current = undefined; setPending(undefined); setStorageError(unreadable); return true;
  };
  const changeLayout = async (action?: LayoutAction) => {
    if (flight.current || !state || !mounted.current) return;
    if (confirmedLayout.current) { settleConfirmedLayout(); return; }
    const command = pending ?? (action ? { requestId: crypto.randomUUID(), epoch: snapshot.epoch, expectedRevision: state.layout.revision, action } : undefined);
    if (!command) return;
    if (!saveLocal(key + ':pending', command)) { setError('Free browser storage before changing the hub. Your saved layout is kept.'); return; }
    setPending(command); setBusy(true); flight.current = true; setError('');
    try {
      const layout = await request<HubLayout>('agents/hub/layout', command);
      if (mounted.current) { confirmedLayout.current = { command, layout }; setState(s => s && ({ ...s, layout })); settleConfirmedLayout(); reload(r => r + 1); }
    } catch (reason) {
      if (mounted.current) {
        setError(reason instanceof Error ? reason.message : 'The room change is unconfirmed. Reconcile this same change.');
        if (reason instanceof ApiError && ['hub_changed', 'room_missing', 'agent_unavailable', 'desk_occupied', 'hub_full', 'furniture_slot', 'validation', 'epoch_changed'].includes(reason.code)) { if (saveLocal(key + ':pending', null)) setPending(undefined); else setStorageError('The original change was refused, but its saved marker could not be cleared. Reconcile only this original change after storage is available.'); reload(r => r + 1); }
      }
    } finally { flight.current = false; if (mounted.current) setBusy(false); }
  };
  const openTask = async (id: string) => { try { const next = await request<Snapshot>('snapshot'), task = next.tasks.find(t => t.id === id); if (mounted.current) { if (task) actions.editTask(task); else setError('The original Task is unavailable. Its link is kept.'); } } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The Task could not load.'); } };
  const member = state?.roster.find(a => a.id === selected), current = state?.agents.find(a => a.id === selected);
  const editedRoom = roomForm?.id ? state?.layout.rooms.find(room => room.id === roomForm.id) : undefined;
  const readiness = state && !state.runtimeReady && !readError ? <div className="hub-readiness" role="status"><span>{state.runtimeReason || 'Connect the Assistant on this host to run assignments.'}</span>{openSettings && <button onClick={openSettings}>Assistant Settings</button>}</div> : null;
  // These are the saved settings for new assignments, never authority for work in progress.
  const designs = new Map(snapshot.records?.agent.map(row => [row.id, row]));
  const grants = (agent: HubMember) => {
    const row = designs.get(agent.id);
    return !readError && !agent.archived && row && !row.value.archived && row.revision === agent.revision
      ? Object.entries(row.value.access ?? {}) : [];
  };
  const accessSummary = (agent: HubMember) => {
    const entries = grants(agent);
    return ['read', 'edit'].map(mode => {
      const modules = entries.filter(([, level]) => level === mode).map(([key]) => key[0].toUpperCase() + key.slice(1));
      return modules.length ? (mode === 'read' ? 'Read ' : 'Read & edit ') + modules.join(', ') : '';
    }).filter(Boolean).join(' · ');
  };
  const term = query.toLocaleLowerCase().trim();
  const matchesAccess = (a: HubMember) => term && grants(a).some(([key, mode]) =>
    `read ${key}`.includes(term) || mode === 'edit' && `read & edit ${key}`.includes(term));
  const filtered = state?.roster.filter(a => `${a.name} ${a.position}`.toLocaleLowerCase().includes(term) || matchesAccess(a)) ?? [];
  const selectedAccess = member && accessSummary(member);
  const showChart = () => {
    if (!setPresentation('chart')) return;
    if (archived) { setArchived(false); setSelected(undefined); setState(undefined); }
  };
  return <section className="agent-hub" data-chart={inChart} aria-label="Agents">
    <header className="hub-toolbar">
      <div className="hub-heading">{inChart ? <h1>Agent Hub</h1> : <>
        <h1 className="sr-only">Team</h1>
        {state && <span className="metadata">{state.total} {archived ? 'Archived' : 'Team'} {state.total === 1 ? 'Member' : 'Members'}</span>}
      </>}</div>
      <div className="hub-header-actions">
        <div className="hub-switch" aria-label="Team presentation">
          <button aria-pressed={inChart} onClick={showChart}>Chart</button>
          <button aria-pressed={presentation === 'team'} onClick={() => setPresentation('team')}>List</button>
        </div>
        {!inChart && <button ref={searchTrigger} className="compact-utility" aria-label="Search Team" aria-expanded={searchOpen} onClick={() => searchOpen ? closeSearch() : setSearchOpen(true)}><Search size={16}/></button>}
        <button className="primary compact-utility" onClick={() => actions.openAgent()} aria-label="Create Agent"><Plus size={18}/><span>Create Agent</span></button>
        <ComposerMenu label="Team Options" icon={<MoreHorizontal size={20}/>} align="right" placement="below">{dismiss => <>{inChart && <button className="chart-create" onClick={() => { dismiss(); actions.openAgent(); }}>Create Agent</button>}<button onClick={() => { dismiss(); if (setPresentation('team') !== false) { setArchived(a => !a); setSelected(undefined); setState(undefined); } }}>{archived ? 'Show Current Team' : 'Archived Agents'}</button>{!archivedRoster&&<button onClick={()=>{dismiss();showReviews(true);}}>Task Reviews</button>}<button onClick={() => { dismiss(); manage('assignment'); }}>All Assignments</button><button onClick={() => { dismiss(); manage('routines'); }}>Manage Routines</button><button onClick={() => { dismiss(); manage('skills'); }}>Skill Library</button>
          {presentation !== 'hub' && <button onClick={() => { dismiss(); setPresentation('hub'); }}>Headquarters</button>}{unfinished.map((id, i) => <button key={id} onClick={() => { dismiss(); actions.openAgent(id); }}>Resume unfinished agent {i + 1}</button>)}</>}</ComposerMenu>
      </div>
    </header>
    {!inChart && <div className="hub-searchbar">{searchOpen ? <label className="search-input"><Search size={16}/><input ref={searchField} aria-label="Find An Agent" aria-description="Search by name, role or saved access, such as edit Tasks." placeholder="Name, role or access…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); } }}/><button type="button" className="compact-utility" aria-label="Close Team Search" onClick={closeSearch}><X size={16}/></button></label> : query && <span className="hub-query-summary"><button className="compact-utility" onClick={() => setSearchOpen(true)}>Search: {query}</button><button className="compact-utility" aria-label="Clear Team Search" onClick={() => { setQuery(''); searchTrigger.current?.focus({ preventScroll: true }); }}><X size={16}/></button></span>}{archived && <span className="metadata">Archived Agents</span>}{presentation === 'hub' && <><button onClick={()=>openDiscussion()}>Boardroom{meetingError?' · Reconnecting':meetings?.current?.state==='running'?' · Discussing':''}</button><span className="metadata hub-room-count">{state?.layout.rooms.length ?? 0} rooms</span><button disabled={busy || !!pending} onClick={() => openRoom({ name: 'Private office', template: 'private' })}><Plus size={16}/>Add Room</button></>}</div>}
    {storageError && <div className="notice" role="alert"><span>{storageError}</span><button onClick={retain}>Retry Keeping Writing</button></div>}
    {(error || readError) && <p className="field-error" role="alert">{error || readError}</p>}{pending && <div className="notice"><span>{confirmedLayout.current ? 'The room change is confirmed. Its original save marker is kept until browser storage succeeds.' : 'A room change needs confirmation.'}</span><button disabled={busy} onClick={() => void changeLayout()}>{busy ? 'Checking…' : confirmedLayout.current ? 'Keep Confirmed Change' : 'Reconcile Change'}</button></div>}
    {activityPending&&<div className="notice"><span>An agent preference or interaction needs confirmation.</span><button disabled={activityBusy} onClick={()=>void changeActivity({agentId:String(activityPending.agentId),type:String(activityPending.type)},true)}>{activityBusy?'Checking…':'Check Original Change'}</button></div>}
    {(inChart || !member) && readiness}
    {!state && !error && !readError && <LoadingRing label="Opening your saved team…"/>}
    {presentation === 'team' ? <div className="hub-team-list" data-searching={!!term}>
      <div className="hub-team-columns metadata"><span>Agent</span><span>Work &amp; Saved Access</span><span>Status</span></div>
      {filtered.map(agent => <button className="hub-team-row" key={agent.id} aria-pressed={selected === agent.id} onClick={e => pick(agent, e.currentTarget)}>
        <span className="hub-person">
          <SquareLynx appearance={agent.appearance} size="icon" accessibility={{ mode: 'decorative' }}/>
          <span><strong>{agent.name}</strong><small>{agent.position}</small>
            {agent.status !== 'idle' && matchesAccess(agent) && <small>New assignments · {accessSummary(agent)}</small>}
          </span>
        </span>
        <span className="hub-current-work">{readError ? 'Current work could not be checked'
          : agent.status === 'idle' ? agent.archived ? 'Archived' : accessSummary(agent) || 'Available for an assignment'
          : agent.status === 'offline' ? 'No assignment running' : agent.reason}</span>
        <span className="hub-state" data-state={readError ? 'stale' : agent.status}>{readError ? 'Unavailable' : statusLabel(agent)}</span>
      </button>)}
      {state && !filtered.length && <p className="hub-list-empty metadata">{query ? 'No matching agents.' : archived ? 'No archived agents.' : 'Create your first agent to get started.'}</p>}
    </div> : inChart ? state && <TeamChart saved={state.teamRoles} onSaved={teamRoles => {
      if (!mounted.current) return;
      setState(s => s && (s.teamRoles?.revision ?? 0) <= teamRoles.revision ? { ...s, teamRoles } : s);
      void refreshRoles?.().catch(() => { if (mounted.current) setError('Roles saved. Refresh the team before opening chat.'); });
      reload(r => r + 1);
    }} links={state.links} meetings={meetingError ? undefined : meetings} roster={state.roster} agents={state.agents} snapshot={snapshot} stale={!!readError || !verifiedRoster}
      view={chartView} change={changeChart} profile={openProfile} chat={rolesReady ? actions.openChat : undefined} openPlan={actions.openPlan}
      openTeam={actions.openWork} openMeeting={openDiscussion} list={() => setPresentation('team')}/>
      : state && <><Headquarters key={navigationScope} navigationScope={navigationScope} draftKey={key} state={state} meetings={meetings} meetingError={meetingError} selected={selected} current={current} stale={!!readError||!!meetingError} disabled={busy||!!pending} pick={pick} editRoom={room=>openRoom({id:room.id,name:room.name,template:room.template==='commons'?'meeting':room.template})} manageRooms={()=>setRoomsOpen(true)} openDiscussion={openDiscussion} openProfile={openProfile} openPlan={actions.openPlan} openTeam={actions.openWork} assignWork={actions.assignWork} activityCommand={changeActivity} activityBusy={activityBusy||!!activityPending} activityError={activityError} meetingControls={meetingControls} ownerAppearance={snapshot.records?.profile.find(p=>p.id==='profile:owner')?.value.appearance}/>{query&&<div className="hq-search-matches" aria-label="Matching Agents">{filtered.map(a=><button key={a.id} onClick={e=>pick(a,e.currentTarget)}>{a.name}<small>{[a.position, accessSummary(a)].filter(Boolean).join(' · ')}</small></button>)}{!filtered.length&&<p>No matching agents.</p>}</div>}</>}
    {member && presentation === 'team' && <aside className="hub-inspector card" aria-label={`${member.name} profile`} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}><button ref={closeButton} className="icon-button hub-close" aria-label="Close agent profile" onClick={close}><X size={20}/></button><SquareLynx appearance={member.appearance} size="roster" accessibility={{ mode: 'decorative' }}/><h2>{member.name}</h2><p>{member.position}</p><span className="hub-state" data-state={readError ? 'stale' : member.status}>{readError ? 'Unavailable' : statusLabel(member)}</span><p className="metadata">{designs.get(member.id)?.value.purpose}</p>{selectedAccess && <p className="metadata"><strong>Saved access for new assignments</strong><br/>{selectedAccess}</p>}<div className="button-row"><button onClick={() => setProfileOpen(true)}>Open Profile</button><button onClick={() => actions.openAgent(member.id)}>Edit Agent</button>{actions.openChat && <button id={`direct-chat-team-${member.id}`} disabled={member.archived} onClick={() => chat(member.id)}>Chat</button>}<button className="primary" disabled={member.archived} onClick={() => actions.assignWork(member.id)}>Assign Work</button></div>{readiness}{current ? <AgentWork current={current} actions={actions} inspect={setDetail} openTask={openTask} manage={manage}/> : <LoadingRing label="Opening saved work…"/>}{state && !member.archived && <details><summary>Workspace</summary><p className="metadata">Choose an unoccupied private office. Each agent has their own room.</p><select aria-label={`Workspace for ${member.name}`} disabled={busy || !!pending} value={JSON.stringify(state.layout.placements[member.id])} onChange={e => { const placement = JSON.parse(e.target.value); void changeLayout({ type: 'place-agent', agentId: member.id, ...placement }); }}>{state.layout.rooms.flatMap(r => roomTemplates[r.template].desks.map((_, desk) => ({ roomId: r.id, desk, name: r.name }))).filter(p => deskAvailable(state.layout, p, member.id)).map(p => <option key={`${p.roomId}/${p.desk}`} value={JSON.stringify({ roomId: p.roomId, desk: p.desk })}>{p.name} · Desk {p.desk + 1}</option>)}</select></details>}</aside>}
    {roomForm && roomOpen && <Dialog title={roomForm.id ? 'Room Settings' : 'Add Room'} close={closeRoom}><form onSubmit={e => { e.preventDefault(); if (roomForm.id && !editedRoom) { setError('The original room is unavailable. Your kept writing is preserved.'); return; } void changeLayout(roomForm.id ? { type: 'rename-room', roomId: roomForm.id, name: roomForm.name } : { type: 'add-room', template: roomForm.template, name: roomForm.name }); }}>{roomNotice && <p role="status" className="notice">{roomNotice}</p>}<label>Name<input required maxLength={80} value={roomForm.name} onChange={e => changeRoom({ ...roomForm, name: e.target.value })}/></label>{!roomForm.id && <label>Room Type<select value={roomForm.template} onChange={e => changeRoom({ ...roomForm, template: e.target.value as typeof roomForm.template })}><option value="private">Private office · 1 agent</option><option value="studio">Shared studio · additional space</option><option value="meeting">Small meeting room</option><option value="boardroom">Boardroom · long table and 12 chairs</option></select></label>}{roomForm.id && !editedRoom && <p className="notice" role="status">The original room is unavailable. Your kept writing is preserved.</p>}{editedRoom && <div className="hub-room-furnishings">{roomFurniture(editedRoom).map(item => <label key={item.id}>{item.name}<select value={item.kind} disabled={busy || !!pending} onChange={e => void changeLayout({ type: 'furnish-room', roomId: roomForm.id!, slot: item.id, furniture: e.target.value as FurnitureKind })}>{item.choices.map(kind => <option key={kind} value={kind}>{furnitureChoices[kind]}</option>)}</select></label>)}</div>}{error && <p role="alert" className="field-error">{error}</p>}<div className="button-row"><button type="button" disabled={busy} onClick={closeRoom}>Close</button><button type="button" disabled={busy || !!pending} onClick={discardRoom}>Discard Kept Writing</button><button className="primary" disabled={busy || !!pending || !roomForm.name.trim() || !!roomForm.id && !editedRoom}>{busy ? 'Saving…' : roomForm.id ? 'Save Name' : 'Add Room'}</button></div></form></Dialog>}
    {roomsOpen&&state&&<Dialog title="Manage Rooms" close={()=>setRoomsOpen(false)}><div className="hq-room-manager">{state.layout.rooms.map(room=><button key={room.id} onClick={()=>{if(openRoom({id:room.id,name:room.name,template:room.template==='commons'?'meeting':room.template}))setRoomsOpen(false);}}><span>{room.name}</span><small>Room Settings & Furniture</small></button>)}<button className="primary" disabled={busy||!!pending} onClick={()=>{if(openRoom({name:'Private Office',template:'private'}))setRoomsOpen(false);}}>Add Room</button></div></Dialog>}
    {reviewsOpen && <HubTaskReviews key={snapshot.epoch+':'+snapshot.deviceId} snapshot={snapshot} state={state}
      stale={!!readError||!verifiedRoster||!!activityPending} close={()=>showReviews(false)}
      profile={(m,e)=>{showReviews(false);openProfile(m,e);}}/>}
    {profileOpen && member && <AgentProfile key={member.id} editingDesign={editingDesign} member={member} current={current}
      status={readError ? 'Unavailable' : statusLabel(member)} close={() => setProfileOpen(false)}
      design={!readError && designs.get(member.id)?.revision === member.revision ? designs.get(member.id)?.value : undefined}
      draftKey={key + ':personality:' + member.id} navigationScope={navigationScope}
      preference={state?.activity?.preferences.find(p => p.agentId === member.id)} activityAvailable={!!state?.activity && !readError}
      busy={activityBusy} error={activityPending ? 'Check the original preference change in the hub first.' : activityError}
      save={async ({ sleep, ...value }, expectedRevision) => {
        if (readError || designs.get(member.id)?.revision !== member.revision || member.archived) return false;
        return changeActivity({ type: 'preferences', agentId: member.id, expectedRevision, value });
      }}
      assign={() => actions.assignWork(member.id)} chat={rolesReady && actions.openChat ? () => chat(member.id) : undefined}
      edit={actions.openAgent} routine={actions.openRoutine} manage={view => {
        // A direct trip to the library or routines should not reopen the
        // originating profile over the next editor when the hub remounts.
        retained.current.profileOpen = false;
        if (!retain()) { retained.current.profileOpen = true; return; }
        setProfileOpen(false);
        manage(view);
      }}
      office={presentation === 'hub' && !member.archived&&<label>Room<select value={JSON.stringify(state?.layout.placements[member.id])} disabled={busy||!!pending} onChange={e=>{const placement=JSON.parse(e.target.value);void changeLayout({type:'place-agent',agentId:member.id,...placement});}}>{state?.layout.rooms.flatMap(room=>roomTemplates[room.template].desks.map((_,desk)=>({roomId:room.id,desk,name:room.name}))).filter(p=>deskAvailable(state.layout,p,member.id)).map(p=><option key={p.roomId+'/'+p.desk} value={JSON.stringify({roomId:p.roomId,desk:p.desk})}>{p.name} · Desk {p.desk+1}</option>)}</select></label>}>
      {readiness}{current ? <AgentWork compact current={current} actions={actions} inspect={setDetail} openTask={openTask} manage={manage}/> : <LoadingRing label="Opening saved work…"/>}
    </AgentProfile>}
    {meetingOpen&&state&&<HubMeetingPanel key={navigationScope} navigationScope={navigationScope} unavailable={meetingError} state={meetings} roster={state.roster.filter(a=>!a.archived)} layout={state.layout} epoch={snapshot.epoch} draftKey={key+':meeting-draft'} refresh={()=>bumpMeeting(v=>v+1)} controls={meetingControls} initialMeetingId={meetingId} onSelection={selectDiscussion} close={closeDiscussion}/>}
    {detail && <AssignmentReview id={detail} close={() => setDetail(undefined)}/>}
  </section>;
}
export function AgentWork({ compact, current, actions, inspect, openTask, manage }: { compact?: boolean; current: HubAgent; actions: Actions; inspect: (id: string) => void; openTask: (id: string) => Promise<void>; manage: Props['manage'] }) {
  return <><section className="hub-current-card"><h3>Current Work</h3><p>{current.status === 'offline' ? 'No assignment running.' : current.reason}</p>{current.team?.conversationId&&actions.openWork&&<button onClick={()=>actions.openWork!(current.team!.conversationId!)}>Open Team Conversation</button>}{current.reviews.map(review => <button className="hub-work-link" key={review.attemptId} onClick={() => actions.openPlan(review.assignmentId, review.attemptId)}>Review Changes · {review.title}<small>{review.count} to review</small></button>)}{current.active && <button onClick={() => actions.openPlan(current.active!.assignmentId, current.active!.id)}>Open Assignment</button>}{!current.active && current.latest && <>{(!compact || !current.reviews.some(r => r.attemptId === current.latest?.id)) && <strong>{current.latest.title}</strong>}{(!compact || current.latest.message !== current.reason) && <p className="metadata">{current.latest.message}</p>}<button onClick={() => actions.openPlan(current.latest!.assignmentId, current.latest!.id)}>Open Result & History</button></>}</section>{!!current.plans.length && <details><summary>Assignments · {current.plans.length}</summary>{current.plans.map(p => <button className="hub-work-link" key={p.id} onClick={() => actions.openPlan(p.id)}>{p.title}</button>)}</details>}{!compact && <details><summary>Routines{current.routines.length ? ` · ${current.routines.length}` : ''}</summary>{current.routines.map(r => <button className="hub-work-link" key={r.id} onClick={() => actions.openRoutine(r.id)}>{r.name}<small>{r.attention ? 'Needs review' : r.nextAt ? new Date(r.nextAt).toLocaleString() : 'Paused'}</small></button>)}<button onClick={() => manage('routines')}>Manage Routines</button></details>}{(!!current.tasks.length || !!current.content.length) && <details><summary>Linked Work</summary>{current.tasks.map(t => <button className="hub-work-link" key={t.id} onClick={() => void openTask(t.id)}>{t.title}<small>{t.status}</small></button>)}{current.content.map(c => <button className="hub-work-link" key={c.id} onClick={() => actions.openContent(c.id)}>{c.title}<small>{c.stage}</small></button>)}</details>}{!compact && <details><summary>Skills &amp; Capabilities</summary><button onClick={() => actions.openAgent(current.id, 'skills')}>Edit Workspace Capabilities</button><button onClick={() => manage('skills')}>Open Skill Library & Reviews</button></details>}{current.latest && <details><summary>Activity Details</summary><p className="metadata">{current.returned} returned attempts · {current.appliedChanges} applied workspace changes · {current.unresolved} attempts need checking</p><button onClick={() => inspect(current.latest!.id)}>Review Saved Inputs</button></details>}</>;
}
