import { useEffect, useRef, useState } from 'react';
import type { HubMember, HubState } from '../../../packages/domain/agent-hub';
import type { Snapshot } from '../../../packages/domain/contracts';
import { automaticSkills, reviewSkills, skillKeys, type ReviewSkill } from '../../../packages/domain/review-skills';
import { ArrowRight, Search } from './icons';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { TaskHelpPanel } from './TaskHelpPanel';
import { Dialog } from './ui';
import './task-help.css';

const explain:Record<ReviewSkill,string>={
  start:'Finds the smallest action that moves the task forward.',
  timing:'Checks the estimate against your deadline.',
  handoff:'Points out a handoff you might need to confirm.',
  sequence:'Checks what has to happen first.',
  risk:'Flags a costly assumption and suggests a reversible test.',
};
type Props={
  snapshot:Snapshot;state?:HubState;stale:boolean;
  close:()=>void;profile:(member:HubMember,trigger:HTMLElement)=>void;
};

export function HubTaskReviews({snapshot,state,stale,close,profile}:Props){
  const [skills,showSkills]=useState(false),[skill,filter]=useState<ReviewSkill|''>('');
  const [selection,select]=useState<{id:string;revision:number}>(),[query,search]=useState('');
  const [count,more]=useState(8);
  const start=useRef<HTMLButtonElement>(null),current=useRef<HTMLButtonElement>(null);
  const previous=useRef<string|undefined>(undefined);
  const term=query.trim().toLocaleLowerCase();
  const tasks=snapshot.tasks.filter(({value:t})=>['open','active'].includes(t.status)&&
    !t.trashed&&!t.workLink&&!t.workResult&&!t.origin&&
    !(t.projectId&&snapshot.projectOrganization?.some(p=>p.projectId===t.projectId&&p.deleted)));
  const chosen=tasks.find(t=>t.id===selection?.id&&t.revision===selection.revision);
  const matches=tasks.filter(t=>t.value.title.toLocaleLowerCase().includes(term));
  const people=state?.roster.filter(m=>!m.archived).map(m=>{
    const design=snapshot.records?.agent.find(a=>a.id===m.id && a.revision===m.revision&&!a.value.archived);
    const p=state.activity?.preferences.find(item=>item.agentId===m.id);
    const rule=p?.value.secondOpinion,limit=p?.reviewSlots;
    const canRead=design&&p&&!!design.value.access?.tasks&&p.value.taskHelp!=='off';
    const automatic=canRead && p.value.initiative==='proactive'&&rule?.when==='complex';
    const auto=automatic && ['either','support'].includes(p.value.taskHelp??'')?automaticSkills(rule):[];
    const leads=automatic&&['either','lead'].includes(p.value.taskHelp??'');
    const status=!design||!p?'Check Profile':!design.value.access?.tasks?'Requires Tasks Access':
      p.value.taskHelp==='off'?'Reviews Off':!rule?'Pairs Only':p.value.sleep!=='awake'?'Asleep':
      p.busy?'Busy':!limit?'Checking Slots':limit.remaining?limit.remaining+' of '+rule.limit+' left':
      limit.next?'Next Slot '+new Date(limit.next).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit',
        timeZone:snapshot.layout.value.timezone}):'Limit Reached';
    return {m,p,canRead,rule,auto,leads,status};
  }).filter(item=>!skill||item.canRead&&item.rule?.skills.includes(skill))??[];

  useEffect(()=>{
    if(selection){previous.current=selection.id;start.current?.focus();}
    else if(previous.current){current.current?.focus();previous.current=undefined;}
  },[selection]);
  const back=()=>select(undefined);
  return <Dialog title="Task Reviews" close={close}>
    <div className="review-directory">
      {selection?<button type="button" className="review-back" ref={start} onClick={back}>All Tasks</button>:
        <div className="hub-switch" aria-label="Task reviews">
          <button type="button" aria-pressed={!skills} onClick={()=>showSkills(false)}>Open Tasks</button>
          <button type="button" aria-pressed={skills} onClick={()=>showSkills(true)}>Team Skills</button>
        </div>}
      {!state||stale||!state.activity?<p role="status">Checking the latest team and permissions…</p>:selection?
        chosen?<>
          <TaskHelpPanel key={chosen.id+':'+chosen.revision} task={chosen} snapshot={snapshot}
            minute={Math.floor(state.observedAt/60000)} backToTasks={back}/></>:
          <p role="status">This task changed. Return to All Tasks for the current version.</p>:
      skills?<>
        <label>Find A Specialist<select value={skill} onChange={e=>filter(e.target.value as ReviewSkill|'')}>
          <option value="">All Review Skills</option>
          {skillKeys.map(key=><option value={key} key={key}>{reviewSkills[key].name}</option>)}
        </select></label>
        {skill&&<p>{explain[skill]}</p>}
        <p>Each second opinion uses one slot per person for 24 hours. Daily limits still apply.</p>
        <div className="adviser-list">{people.map(({m,p,canRead,rule,auto,leads,status})=>
          <button type="button" key={m.id} onClick={e=>profile(m,e.currentTarget)}>
            <SquareLynx appearance={m.appearance} size="roster" accessibility={{mode:'decorative'}}/>
            <span><strong>{m.name}</strong> <small>{m.position}</small>
              {canRead && rule&&<span className="adviser-offers">
                {leads&&<b data-auto="true">Auto Lead</b>}
                {rule.skills.map(key=><b data-auto={auto.includes(key)} key={key}>
                  {reviewSkills[key].name}{auto.includes(key)?' · Auto':' · Ask'}</b>)}
                {!rule.skills.length&&!leads&&<b>Lead By Request</b>}
              </span>}
              <small>{status}{canRead&&rule?' · '+(p?.value.helpMinutes??6)+' min limit':''}</small>
            </span><ArrowRight size={17}/>
          </button>)}</div>
        {!people.length&&<p role="status">{skill?'No one offers this skill yet. Choose All Review Skills to open a profile.':'Add a team member to offer a review skill.'}</p>}
        <p>Open a profile and select Skills to change review rules.</p>
      </>:<>
        <p>Pick one task to see its saved advice or choose a review team.</p>
        <label className="review-search"><Search size={18}/><input type="search" value={query} aria-label="Find an open task"
          placeholder="Find an open task" onChange={e=>{search(e.target.value);more(8);}}/></label>
        <div className="review-task-list">{matches.slice(0,count).map(t=>
          <button type="button" key={t.id} ref={t.id===previous.current?current:undefined}
            onClick={()=>select({id:t.id,revision:t.revision})}>
            <span><strong dir="auto">{t.value.title}</strong>
              <small>{[t.value.status==='active'?'In Progress':'Open',t.value.due?'Due '+t.value.due:'',
                t.value.estimateMinutes?t.value.estimateMinutes+' min':''].filter(Boolean).join(' · ')}</small>
            </span><ArrowRight size={17}/>
          </button>)}</div>
        {matches.length>count&&<button type="button" onClick={()=>more(n=>n+8)}>Show More Tasks</button>}
        {!matches.length&&<p role="status">{term?'No matching tasks. Try a shorter title.':'No open tasks to review. You can still check Team Skills.'}</p>}
      </>}
    </div>
  </Dialog>;
}
