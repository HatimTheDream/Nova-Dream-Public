import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { HubAgent, HubMember, HubState } from '../../../../../packages/domain/agent-hub';
import type { HubMeetingState } from '../../../../../packages/domain/hub-meetings';
import { roomFurniture, type HubRoom } from '../../../../../packages/domain/hub-layout';
import { TaskHelpSettings } from '../../TaskHelpSettings';
import { agentActivityPreferencesSchema, restoreReviewDraft, reviewDraftNeedsConfirmation, defaultAgentActivityPreferences, personalityLabels, type AgentActivityCommand, type AgentActivityPreferences } from '../../../../../packages/domain/agent-activity';
import { SquareLynx } from '../square-lynx/SquareLynx';
import { Dialog } from '../../ui';
import { readLocal, saveLocal } from '../../api';
import { RetainedLocalDrafts } from '../../retained-local-drafts';
import { registerAgentDraftNavigation } from '../../agent-workspace-navigation';
import { ComposerMenu } from '../../ComposerMenu';
import { ArrowLeft, ArrowRight, FileText, History, MessageSquare, Moon, MoreHorizontal, Settings2, Sun } from '../../icons';
import { useHeadquartersMotion } from './useHeadquartersMotion';
import type { HubMeetingControls } from './useHubMeetingControls';
import furnitureUrl from './assets/nova-hub-furniture-p01.png';

type ActivityInput = Omit<AgentActivityCommand,'requestId'|'epoch'|'expectedRevision'> & Record<string,unknown>;
type Props = {
  navigationScope?: string; draftKey:string; state: HubState; meetings?: HubMeetingState; meetingError: string; selected?: string; current?: HubAgent; stale: boolean; disabled: boolean;
  pick: (member: HubMember, element: HTMLElement) => void; editRoom: (room: HubRoom) => void; manageRooms: () => void;
  openDiscussion: (id?: string) => void; openProfile: (member: HubMember, element: HTMLElement) => void; openPlan: (id:string,attemptId?:string)=>void; openTeam?:(id:string)=>void; assignWork:(id:string)=>void;
  activityCommand: (input: ActivityInput)=>Promise<boolean>; activityBusy: boolean; activityError: string; meetingControls: HubMeetingControls;
  ownerAppearance: unknown;
};
const statusLabel = (member: HubMember) => ({ working:'Working', 'waiting-owner':'Needs Review', 'waiting-provider':'Waiting For Worker', failed:'Failed', idle:'Ready', offline:'Offline' })[member.status];
const furnitureFrame:Record<string,number>={'walnut-desk':0,'birch-desk':0,'sage-sofa':1,'cream-sofa':1,plant:2,bookcase:3,'meeting-table':4,'coffee-bar':6,'sage-rug':7,'sand-rug':7};
function RoomFurniture({room}:{room?:HubRoom}) {
  return <span className="hq-furniture" aria-hidden="true">{room&&roomFurniture(room).filter(f=>f.kind!=='none'&&f.kind!=='board-table').map(f=><span key={f.id} data-slot={f.id} data-kind={f.kind} style={{'--hq-frame':furnitureFrame[f.kind]??0,backgroundImage:`url(${furnitureUrl})`,filter:['birch-desk','cream-sofa','sand-rug'].includes(f.kind)?'brightness(1.35) saturate(.55)':undefined} as CSSProperties}/>)}</span>;
}

type PersonalityDraft={value:AgentActivityPreferences;base:AgentActivityPreferences;revision:number;reviewRules?:boolean};
const warnPersonality=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
const personalityDrafts=new RetainedLocalDrafts<PersonalityDraft>({read:readLocal,write:saveLocal},unsaved=>{
  if(typeof window==='undefined')return;
  if(unsaved)window.addEventListener('beforeunload',warnPersonality);else window.removeEventListener('beforeunload',warnPersonality);
});
export function PersonalityDialog({name,value,revision,draftKey,nextAt,attempts,busy,error,save,close,navigationScope}:{navigationScope?:string;name:string;value:AgentActivityPreferences;revision:number;draftKey:string;nextAt:number|null;attempts:number;busy:boolean;error:string;save:(value:AgentActivityPreferences,revision:number)=>Promise<boolean>;close:()=>void}) {
  const [saved,setSaved]=useState<PersonalityDraft>(()=>{const kept=personalityDrafts.read(draftKey);return kept&&agentActivityPreferencesSchema.safeParse(kept.value).success&&agentActivityPreferencesSchema.safeParse(kept.base).success&&Number.isSafeInteger(kept.revision)&&JSON.stringify(kept.value)!==JSON.stringify(value)&&JSON.stringify(kept.value)!==JSON.stringify(kept.base)?{...kept,
    reviewRules:kept.reviewRules||reviewDraftNeedsConfirmation(kept.value,kept.base),
    value:restoreReviewDraft(kept.value,kept.base)}:{value,base:value,revision};});
  const [discard,setDiscard]=useState(false),[storageError,setStorageError]=useState(personalityDrafts.unsaved(draftKey)),draft=saved.value,dirty=JSON.stringify(saved.base)!==JSON.stringify(draft),conflict=revision!==saved.revision||!!saved.reviewRules;
  const keep=(next:PersonalityDraft)=>{setSaved(next);setStorageError(!personalityDrafts.write(draftKey,next));};
  const writing = useRef(saved); writing.current = saved;
  useEffect(() => navigationScope ? registerAgentDraftNavigation(navigationScope, () => {
    const retained = personalityDrafts.write(draftKey, writing.current); setStorageError(!retained); return retained;
  }) : undefined, [navigationScope, draftKey]);
  const change=(patch:Partial<AgentActivityPreferences>)=>keep({...saved,value:{...draft,...patch}});
  useEffect(()=>{if(conflict&&!dirty&&!busy)keep({value,base:value,revision});},[revision]);
  const confirmSave=async()=>{if(busy||conflict)return;const next=restoreReviewDraft(draft,saved.base);if(await save(next,saved.revision)){keep({value:next,base:next,revision:saved.revision+1});close();}};
  const discardAndClose=()=>{keep({value,base:value,revision});close();};
  const policy=(p:AgentActivityPreferences)=>JSON.stringify([p.sleep,p.initiative,p.intervalMinutes,p.dailyLimit,p.taskHelp,p.helpMinutes,p.secondOpinion]);
  const changedRules=!!saved.reviewRules || conflict && policy(saved.base)!==policy(value);
  const rebase=()=>{
    const next=changedRules?value:{...draft,sleep:value.sleep};
    keep({base:value,revision,value:{...next,
      personality:saved.base.personality===draft.personality?value.personality:draft.personality,
      traits:saved.base.traits===draft.traits?value.traits:draft.traits}});
  };
  return <Dialog title={'Personality · '+name} close={()=>dirty?setDiscard(true):close()}>
    {discard?<><p>Your personality changes have not been saved.</p><div className="button-row"><button className="primary" disabled={busy||conflict} onClick={()=>void confirmSave()}>Save Changes</button><button onClick={discardAndClose}>Discard Changes</button><button onClick={()=>setDiscard(false)}>Keep Editing</button></div></>:<form className="hq-personality-form" onSubmit={e=>{e.preventDefault();void confirmSave();}}>
      {conflict&&<div className="notice" role="alert"><div><strong>{saved.reviewRules?'Review Older Draft':'Saved Personality Changed'}</strong><p>{saved.reviewRules?'This older draft could expand automatic work. Keep your writing with the saved rules, then choose new limits if needed.':changedRules?'The saved activity or review rules changed. You can keep your writing and use the latest rules. Choose any rule changes again.':'Your edits are kept. Review the saved preferences before applying them.'}</p><details><summary>Saved Preferences</summary><p>{personalityLabels[value.personality]} · {value.initiative==='proactive'?'Proactive':'On Request'} · {value.intervalMinutes} minutes · {value.dailyLimit} conversation{value.dailyLimit===1?'':'s'} daily</p><p>{value.traits||'No additional traits.'}</p></details><div className="button-row"><button type="button" onClick={()=>keep({value,base:value,revision})}>Use Saved Preferences</button><button type="button" onClick={rebase}>{changedRules?'Keep My Writing And Use Saved Rules':'Keep My Edits'}</button></div></div></div>}
      <label>Personality<select disabled={busy} value={draft.personality} onChange={e=>change({personality:e.target.value as AgentActivityPreferences['personality']})}>{Object.entries(personalityLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label>Traits<input disabled={busy} maxLength={240} value={draft.traits} placeholder="Patient, curious, direct…" onChange={e=>change({traits:e.target.value})}/></label>
      <fieldset><legend>Initiative</legend><div className="hub-switch">{(['on-request','proactive'] as const).map(mode=><button disabled={busy} type="button" key={mode} aria-pressed={draft.initiative===mode} onClick={()=>change({initiative:mode,...(mode==='on-request' && draft.taskHelp && draft.taskHelp!=='off'?{taskHelp:'ask' as const,...(draft.secondOpinion?{secondOpinion:{...draft.secondOpinion,when:'ask' as const,automatic:[]}}:{})}:{})})}>{mode==='proactive'?'Proactive':'On Request'}</button>)}</div><p>Proactive allows read-only AI conversations between opted-in agents and movement around the office. General discussions can use excerpts of shared assignments. Replies stay in discussion history.</p></fieldset>
      {draft.initiative==='proactive'&&<><div className="hq-preference-limits"><label>Conversation Interval<select disabled={busy} value={draft.intervalMinutes} onChange={e=>change({intervalMinutes:Number(e.target.value)})}>{[15,30,60,120,240,720,1440].map(n=><option key={n} value={n}>{n<60?n+' min':n/60+' hr'}</option>)}</select></label><label>Daily Limit<select disabled={busy} value={draft.dailyLimit} onChange={e=>change({dailyLimit:Number(e.target.value)})}>{[1,2,3,4,6,8,12].map(n=><option key={n} value={n}>{n}</option>)}</select></label></div><p className="metadata">{attempts} of {value.dailyLimit} automatic attempts today.{nextAt?' Next eligible time: '+new Date(nextAt).toLocaleString()+'.':''} Both agents must be awake and available.</p></>}
      <TaskHelpSettings draft={draft} busy={busy} change={change}/>
      {storageError&&<p className="field-error" role="alert">Your edits are kept in this window. Browser storage is unavailable; keep this window open until you save or discard them.</p>}{error&&<p className="field-error" role="alert">{error}</p>}{error&&busy&&<button type="button" onClick={close}>Close And Keep Draft</button>}
      <div className="button-row"><button className="primary" disabled={busy||conflict||!dirty}>{busy?'Saving…':'Save Changes'}</button><button type="button" onClick={()=>dirty?setDiscard(true):close()}>Cancel</button></div>
    </form>}
  </Dialog>;
}

/** Keep a work link and its optional attempt/meeting from one source. */
export function headquartersWorkTarget(current: HubAgent | undefined, member: HubMember | undefined) {
  const review = current?.reviews[0];
  if (review) return { assignmentId: review.assignmentId, attemptId: review.attemptId, meetingId: undefined };
  if (current?.active) return { assignmentId: current.active.assignmentId, attemptId: current.active.id, meetingId: undefined };
  if (current?.latest) return { assignmentId: current.latest.assignmentId, attemptId: current.latest.id, meetingId: undefined };
  return member?.work ? { assignmentId: member.work.assignmentId, attemptId: member.work.attemptId, meetingId: member.work.meetingId } : undefined;
}
export function Headquarters(props: Props) {
  const {state,meetings,selected,current,stale,disabled,pick,activityCommand,activityBusy,activityError,meetingControls}=props;
  const floor=useRef<HTMLDivElement>(null),motion=useHeadquartersMotion(floor,state.roster,state.activity,meetings,stale);
  const [page,setPage]=useState(0),[personalityId,setPersonalityId]=useState<string>(),[sleepId,setSleepId]=useState<string>(),[showActivity,setShowActivity]=useState(false);
  const offices=state.layout.rooms.filter(r=>r.template!=='commons'&&r.template!=='boardroom'),pageSize=6,pages=Math.max(1,Math.ceil(offices.length/pageSize));
  useEffect(()=>{if(!selected)return;const roomId=state.layout.placements[selected]?.roomId,index=offices.findIndex(r=>r.id===roomId);if(index>=0)setPage(Math.floor(index/pageSize));},[selected,state.layout.revision]);
  const visible=offices.slice(Math.min(page,pages-1)*pageSize,(Math.min(page,pages-1)+1)*pageSize),member=state.roster.find(a=>a.id===selected)??state.roster[0],pref=(id:string)=>state.activity?.preferences.find(p=>p.agentId===id),value=(id:string)=>pref(id)?.value??defaultAgentActivityPreferences();
  const gathering=meetings?.current,boardroom=state.layout.rooms.find(r=>r.template==='boardroom'),commons=state.layout.rooms.find(r=>r.template==='commons'),attendees=gathering?.attendees??[];
  const recentReply=gathering?.turns.filter(t=>t.result).at(-1),hasPending=!!meetingControls.pending;
  const sleep=async(id:string)=>{if(value(id).sleep!=='awake'){await activityCommand({type:'wake',agentId:id});return;}if(pref(id)?.busy){setSleepId(id);return;}await activityCommand({type:'sleep',agentId:id});};
  const workTarget=headquartersWorkTarget(current,member),workId=workTarget?.assignmentId;
  const openMemberWork=(agent:HubMember)=>{if(agent.team?.conversationId&&props.openTeam)props.openTeam(agent.team.conversationId);else if(agent.work?.meetingId)props.openDiscussion(agent.work.meetingId);else if(agent.work)props.openPlan(agent.work.assignmentId,agent.work.attemptId);};
  const openWork=()=>{if(current?.team?.conversationId&&props.openTeam)props.openTeam(current.team.conversationId);else if(workTarget?.meetingId)props.openDiscussion(workTarget.meetingId);else if(workId)props.openPlan(workId,workTarget?.attemptId);else if(member)props.assignWork(member.id);};
  const figure=(agent:HubMember,physical=false)=><span className={'hq-avatar'+(motion.wave===agent.id?' hq-wave':'')+(physical?' hq-physical':'')} data-sleep={value(agent.id).sleep}><SquareLynx appearance={agent.appearance} size="icon" expression={motion.expression(agent.id)} accessibility={{mode:'decorative'}}/>{value(agent.id).sleep==='asleep'&&<span className="hq-sleep-cue">Zzz</span>}</span>;
  const visibleAt=(id:string,place:'office'|'commons'|'boardroom')=>(motion.places[id]??'office')===place&&motion.moving?.id!==id;
  return <div className="headquarters">
    <div className="hq-layout"><div className="hq-map-area">
      <div ref={floor} className={'hq-floor'+(Object.keys(motion.slots).length?' hq-occupied':'')} data-moving={!!motion.moving}>
        <div className="hq-offices">
          {visible.map(room=>{const occupants=state.roster.filter(a=>state.layout.placements[a.id]?.roomId===room.id);return <article key={room.id} className="hq-office" data-room-id={room.id}>
            <button className="hq-room-title" disabled={disabled} onClick={()=>props.editRoom(room)} aria-label={'Room Settings: '+room.name}>{room.name}</button>
            {occupants.map(a=><div key={a.id} data-office-agent={a.id}>
              <button className="hq-person" aria-pressed={selected===a.id} onClick={e=>pick(a,e.currentTarget)}><span style={{visibility:visibleAt(a.id,'office')?'visible':'hidden'}}>{figure(a,true)}</span><span><strong>{a.name}</strong><small className="hub-state" data-state={stale?'stale':a.status}>{stale?'Reconnecting':value(a.id).sleep==='asleep'?'Sleeping':value(a.id).sleep==='after-work'?'Sleep Queued':statusLabel(a)}</small></span></button>
              <button className="hq-room-work" onClick={e=>{pick(a,e.currentTarget);openMemberWork(a);}} aria-label={a.team?'Open '+a.team.title:a.work?'Open '+a.work.title:'Select '+a.name}>{a.team||a.work?<><FileText size={13}/><span>{a.team?.title??a.work?.title}</span></>:<span>No Assignment Running</span>}</button>
              <button className="hq-initiative" onClick={()=>setPersonalityId(a.id)}>{value(a.id).initiative==='proactive'?'Proactive':'On Request'}</button>
            </div>)}
            {!occupants.length&&<button className="hq-empty-room" disabled={disabled} onClick={()=>props.editRoom(room)}>Room Settings</button>}
            <RoomFurniture room={room}/>
          </article>;})}
        </div>
        <div className="hq-hallway">
          <span className="hq-you" style={{visibility:motion.moving?.id==='you'||motion.places.you==='visit'?'hidden':'visible'}}><SquareLynx appearance={props.ownerAppearance} size="icon" accessibility={{mode:'decorative'}}/><span>You</span></span>
          <div className="hq-hallway-center">{motion.bubble&&!motion.moving&&!motion.visitor?<button className="hq-bubble-button" onClick={()=>props.openDiscussion(motion.bubble!.meetingId)} aria-label={state.roster.find(a=>a.id===motion.bubble?.speakerId)?.name+' says: '+motion.bubble.fullText+'. Open Discussion'}><span className="hq-bubble-text" data-above={(motion.places[motion.bubble.speakerId]??'office')==='office'}>{motion.bubble.text}</span></button>:<span className="hq-hallway-label" aria-hidden="true">{motion.moving||motion.visitor?'':'Headquarters'}</span>}</div>
          <button className="hq-floor-settings icon-button" aria-label="Manage Rooms" onClick={props.manageRooms}><Settings2 size={17}/></button>
        </div>
        <div className="hq-shared-rooms">
          <article className="hq-boardroom"><button className="hq-room-title" onClick={()=>props.openDiscussion()}>{boardroom?.name??'Boardroom'}</button><div className="hq-table-people">{attendees.map(a=>{const person=state.roster.find(p=>p.id===a.id);return person?<button key={a.id} data-seat-agent={a.id} className="hq-seat" onClick={e=>pick(person,e.currentTarget)} aria-label={person.name+', Boardroom Seat'}><span className="hq-seat-anchor" style={{visibility:visibleAt(person.id,'boardroom')?'visible':'hidden'}}>{figure(person,true)}</span><small>{person.name}</small></button>:null;})}</div><div className="hq-board-table" aria-hidden="true"><span>{gathering?attendees.length+' Participants':'Ready For A Discussion'}</span></div></article>
          <article className="hq-commons"><button className="hq-room-title" disabled={disabled||!commons} onClick={()=>commons&&props.editRoom(commons)}>{commons?.name??'Commons'}</button><RoomFurniture room={commons}/>
            <div className="hq-commons-people">{Object.entries(motion.slots).sort((a,b)=>a[1]-b[1]).map(([id,slot])=>{const a=state.roster.find(a=>a.id===id);return a?<button key={id} data-commons-agent={id} className="hq-commons-person" style={{gridColumn:slot%2+1,gridRow:Math.floor(slot/2)+1}} onClick={e=>pick(a,e.currentTarget)} aria-label={a.name+', Commons'}><span className="hq-commons-anchor" style={{visibility:visibleAt(id,'commons')?'visible':'hidden'}}>{figure(a,true)}</span><small style={{visibility:visibleAt(id,'commons')?'visible':'hidden'}}>{a.name}</small></button>:null;})}</div>
            <button className="hq-coffee-action" disabled={!member||stale||activityBusy||!state.activity||value(member.id).sleep!=='awake'||pref(member.id)?.busy} onClick={()=>member&&void activityCommand({type:'interact',agentId:member.id,action:'coffee'})}>Coffee Break</button>
          </article>
        </div>
        {motion.moving&&<span className="hq-traveler" style={{left:motion.moving.x-14,top:motion.moving.y-28,transform:`rotate(${motion.moving.tilt}deg)`,opacity:motion.moving.opacity}} aria-hidden="true"><SquareLynx appearance={motion.moving.id==='you'?props.ownerAppearance:state.roster.find(a=>a.id===motion.moving?.id)?.appearance} size="icon" accessibility={{mode:'decorative'}}/></span>}
        {motion.visitor&&motion.moving?.id!=='you'&&<span className="hq-visitor" style={{left:motion.visitor.x-14,top:motion.visitor.y-28}} aria-label="You are visiting the office"><SquareLynx appearance={props.ownerAppearance} size="icon" accessibility={{mode:'decorative'}}/></span>}
      </div>
      {pages>1&&<div className="hq-room-pages"><button className="icon-button" disabled={page===0} onClick={()=>setPage(p=>p-1)} aria-label="Previous Rooms"><ArrowLeft size={16}/></button><span>{page+1} Of {pages} · {offices.length} Rooms</span><button className="icon-button" disabled={page>=pages-1} onClick={()=>setPage(p=>p+1)} aria-label="Next Rooms"><ArrowRight size={16}/></button></div>}
      {member&&<div className="hq-selected-bar"><button className="hq-selected-person" onClick={event=>props.openProfile(member,event.currentTarget)}>{figure(member)}<span><strong>{member.name}</strong><small>{member.position}</small></span></button><button className="hq-current-work" onClick={openWork}><span>{current?.team?.title??current?.active?.title??current?.reviews[0]?.title??current?.latest?.title??member.team?.title??member.work?.title??'Assign Work'}</span><small>{stale?'Status is reconnecting.':current?.reason??member.reason}</small></button><div className="hq-selected-actions"><button onClick={()=>setPersonalityId(member.id)} disabled={!state.activity}>Personality</button><button onClick={()=>void sleep(member.id)} disabled={stale||activityBusy||!state.activity}>{value(member.id).sleep==='awake'?<Moon size={15}/>:<Sun size={15}/>}{value(member.id).sleep==='awake'?'Sleep':value(member.id).sleep==='after-work'?'Cancel Sleep':'Wake'}</button><ComposerMenu label="Interact" icon={<MoreHorizontal size={18}/>} align="right" placement="above">{dismiss=><>{([['hello','Say Hello'],['coffee','Coffee Break'],['visit','Visit Office'],['office','Return To Office']] as const).map(([action,label])=><button key={action} disabled={stale||activityBusy||value(member.id).sleep!=='awake'||pref(member.id)?.busy} onClick={()=>{dismiss();void activityCommand({type:'interact',agentId:member.id,action});}}>{label}</button>)}<button onClick={()=>{dismiss();setShowActivity(true);}}>Activity & Decisions</button></>}</ComposerMenu></div></div>}
      {activityError&&<p className="field-error" role="alert">{activityError}</p>}
    </div><aside className="hq-discussion" aria-label="Boardroom Discussion"><header><h2><MessageSquare size={17}/>Discussion</h2><button className="icon-button" aria-label="Past Discussions" onClick={()=>props.openDiscussion(meetings?.history[0]?.id)}><History size={17}/></button></header>
      {props.meetingError&&<p className="field-error" role="status">{props.meetingError}</p>}{meetingControls.error&&<p className="field-error" role="alert">{meetingControls.error}</p>}{hasPending&&<div className="notice"><span>A discussion change needs confirmation.</span><button disabled={meetingControls.busy} onClick={()=>void meetingControls.command(meetingControls.pending!)}>Check Original Change</button></div>}
      {gathering?<><h3>{gathering.title}</h3><p className="hq-agenda">{gathering.agenda}</p><div className="hq-discussion-people">{attendees.map(a=>{const person=state.roster.find(p=>p.id===a.id);return <button key={a.id} onClick={e=>person&&pick(person,e.currentTarget)}>{person&&figure(person)}<span>{a.name}</span></button>;})}</div><p className="hq-discussion-status" role="status">{gathering.message}</p><div className="hq-discussion-actions">{['gathered','paused'].includes(gathering.state)&&gathering.next<gathering.turns.length?<button className="primary" disabled={meetingControls.busy||hasPending||!!props.meetingError} onClick={()=>void meetingControls.command({type:'start',meetingId:gathering.id,expectedRevision:gathering.revision})}>{gathering.state==='paused'?'Continue Discussion':'Start Discussion'}</button>:gathering.state==='running'?<button disabled={meetingControls.busy||hasPending||!!props.meetingError} onClick={()=>void meetingControls.command({type:'pause',meetingId:gathering.id,expectedRevision:gathering.revision})}>Pause Discussion</button>:null}<button onClick={()=>props.openDiscussion(gathering.id)}>Open Discussion</button></div>{recentReply?.result&&<button className="hq-returned-reply" onClick={()=>props.openDiscussion(gathering.id)}><strong>{recentReply.agentName}{recentReply.kind==='summary'?' · Summary':''}</strong><span>{recentReply.result.text}</span></button>}</>:<><p className="hq-empty-discussion">Choose a question and invite your team. Contributions and the summary stay with the original discussion.</p><button className="primary" onClick={()=>props.openDiscussion()}>New Discussion</button></>}
      {!!meetings?.history.length&&<div className="hq-past-discussions"><h3>Past Discussions</h3>{meetings.history.slice(0,3).map(m=><button key={m.id} onClick={()=>props.openDiscussion(m.id)}><span>{m.title}</span><small>{new Date(m.createdAt).toLocaleDateString()}</small></button>)}</div>}
    </aside></div>
    {personalityId&&<PersonalityDialog navigationScope={props.navigationScope} key={props.draftKey+':personality:'+personalityId} draftKey={props.draftKey+':personality:'+personalityId} revision={pref(personalityId)?.revision??0} name={state.roster.find(a=>a.id===personalityId)?.name??'Agent'} value={value(personalityId)} nextAt={pref(personalityId)?.nextConversationAt??null} attempts={pref(personalityId)?.conversationsToday??0} busy={activityBusy} error={activityError} close={()=>setPersonalityId(undefined)} save={async(draft,expectedRevision)=>{const {sleep,...saved}=draft;return activityCommand({type:'preferences',agentId:personalityId,expectedRevision,value:saved});}}/>}
    {sleepId&&<Dialog title={'Sleep · '+(state.roster.find(a=>a.id===sleepId)?.name??'Agent')} close={()=>setSleepId(undefined)}><p>The original work is still active or needs confirmation. Sleep After Work keeps it intact and stops new automatic activity.</p><div className="button-row"><button className="primary" disabled={activityBusy} onClick={async()=>{if(await activityCommand({type:'sleep',agentId:sleepId}))setSleepId(undefined);}}>Sleep After Work</button>{gathering?.state==='running'&&gathering.attendees.some(a=>a.id===sleepId)&&<button disabled={activityBusy} onClick={async()=>{if(await activityCommand({type:'sleep',agentId:sleepId,pauseMeeting:{id:gathering.id,revision:gathering.revision}}))setSleepId(undefined);}}>Pause Discussion And Sleep</button>}<button onClick={()=>setSleepId(undefined)}>Keep Awake</button></div>{activityError&&<p className="field-error" role="alert">{activityError}</p>}</Dialog>}
    {showActivity&&<Dialog title="Activity & Decisions" close={()=>setShowActivity(false)}><div className="hq-activity-list">{(state.activity?.events??[]).filter(e=>e.agentId===member?.id).slice(-12).reverse().map(e=><article key={e.id}><strong>{e.action==='conversation'?'Work Conversation':e.action==='office'?'Return To Office':e.action==='coffee'?'Coffee Break':e.action==='visit'?'Visit Office':e.action==='hello'?'Say Hello':e.action==='sleep'?'Sleep':'Wake'}</strong><time>{new Date(e.at).toLocaleString()}</time><p>{e.reason}</p>{e.meetingId&&<button onClick={()=>{setShowActivity(false);props.openDiscussion(e.meetingId);}}>Open Discussion</button>}</article>)}{!(state.activity?.events??[]).some(e=>e.agentId===member?.id)&&<p>No activity has been recorded for this agent.</p>}{state.activity?.sleepRequests.filter(i=>i.agentId===member?.id&&i.state!=='requested').map(i=><article key={i.id}><strong>{i.state==='review'?'Sleep Needs Review':'Sleep Pause Pending'}</strong><p>{i.message??'The original pause needs confirmation. The held work is kept.'}</p><button onClick={()=>props.openDiscussion(i.meetingId)}>Open Original Discussion</button></article>)}{state.activity?.conversations.filter(c=>c.state==='blocked'&&c.agentIds.includes(member?.id??'')).map(c=><article key={c.id}><strong>Conversation Needs Review</strong><p>{c.message}</p>{c.meetingId&&<button onClick={()=>props.openDiscussion(c.meetingId)}>Open Original Discussion</button>}</article>)}</div></Dialog>}
  </div>;
}
