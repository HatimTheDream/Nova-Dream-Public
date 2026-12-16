import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Snapshot, Entity, Task } from '../../../packages/domain/contracts';
import type { TaskHelpCommand, TaskHelpView, HelpChoice } from '../../../packages/domain/task-help';
import { permitsReview, reviewReasons, reviewSkills, skillOptions, type SecondOpinion } from '../../../packages/domain/review-skills';
import type { DecisionCommand } from '../../../packages/domain/review-decision';
import { ReviewChoice } from './ReviewChoice';
import { request } from './api';
import { ArrowRight, Clock3, Shield, Sparkles, UserRound, Users } from './icons';
import { Dialog } from './ui';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import './task-help.css';

const path='agents/task-help';
type Props={task:Entity<Task>;snapshot:Snapshot;minute:number;onlyReceipt?:boolean;decisionChanged?:()=>void;backToTasks?:()=>void};
function RequestFrame({children,inline,close}:{children:ReactNode;inline:boolean;close:()=>void}){
  return inline?<>{children}</>:<Dialog title="Ask The Team" close={close} size="choice">{children}</Dialog>;
}
function initial(choices:HelpChoice[],role:string,except?:string) {
  const available=choices.filter(c=>c.id!==except);
  const matches=available.filter(c=>c.position.trim().toLowerCase()===role.toLowerCase());
  return (matches.length===1?matches[0]:available[0])?.id??'';
}
type PickPair={lead:string;helper:string;review:string;second?:SecondOpinion};
const pick=(view:TaskHelpView):PickPair=>{
  const lead=initial(view.choices,'Planner');
  return {lead,helper:initial(view.choices,'Personal Development Coach',lead),review:view.review};
};
function Person({person,snapshot,compact}:{person?:HelpChoice;snapshot:Snapshot;compact?:boolean}){
  const match=snapshot.records?.agent.find(a=>a.id===person?.id && a.value.name===person.name && !a.value.archived);
  return <div>{match?<SquareLynx appearance={match.value.appearance} size="roster" accessibility={{mode:'decorative'}}/>:<UserRound size={32}/>}
    {!compact&&<small>{person?.position}</small>}</div>;
}
export function TaskHelpPanel({task,snapshot,minute,onlyReceipt,decisionChanged,backToTasks}:Props){
  const [state,set]=useState<TaskHelpView>(),[open,show]=useState(!!backToTasks),[pair,choose]=useState<PickPair>();
  const [busy,wait]=useState(false),[problem,warn]=useState(''),[readAgain,refresh]=useState(0);
  const writing=useRef(false),serial=useRef(0);
  const id=task.id,revision=task.revision,epoch=snapshot.epoch;
  const available=(snapshot.records?.agent??[]).filter(a=>!a.value.archived&&a.value.access?.tasks).length>=2;
  const visible=(!!backToTasks||available||onlyReceipt||!!snapshot.records?.agent?.length)&&!task.value.workLink&&!task.value.workResult&&!task.value.origin;
  const data=state?.epoch===epoch && state.taskId===id && state.taskRevision===revision?state:undefined;
  const active=data?.activity;
  const pending=active?.state==='working'||active?.state==='queued';
  useEffect(()=>{
    if(!visible)return;
    const seq=++serial.current,controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      if(writing.current||document.hidden||seq!==serial.current)return;
      try{
        const args=new URLSearchParams({taskId:id,taskRevision:String(revision)});
        const value=await request<TaskHelpView>(path+'?'+args,undefined,controller.signal);
        if(seq!==serial.current||writing.current||value.epoch!==epoch||value.taskId!==id||value.taskRevision!==revision)return;
        set(value);
        if(backToTasks&&!value.activity)choose(previous=>previous??pick(value));
        if(['working','queued'].includes(value.activity?.state??''))timer=setTimeout(()=>void read(),5000);
      }catch{if(seq===serial.current&&!writing.current){set(undefined);if(backToTasks)warn('This task could not be verified. Check the latest task and team.');}}
    };
    const wake=()=>{if(!document.hidden)refresh(n=>n+1);};
    void read();document.addEventListener('visibilitychange',wake);
    return ()=>{serial.current++;controller.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',wake);};
  },[visible,id,revision,epoch,minute,readAgain]);
  if(onlyReceipt&&(!visible||!active))return <p role="status">{problem||(visible&&!state?'Checking the latest review…':'This review has changed. Check the Agent Hub.')}</p>;
  if(backToTasks&&!data)return <p role="status">{problem||'Checking the current task and team…'}</p>;
  if(!visible||!data&&!problem&&!open)return null;
  const stale=!!(pair&&pair.review!==data?.review);
  const selected=(key:'lead'|'helper')=>data?.choices.find(c=>c.id===pair?.[key]);
  const lead=selected('lead'),helper=selected('helper');
  const second=pair?.second,reviewer=data?.choices.find(c=>c.id===second?.reviewer);
  const focusOptions=data&&lead?.team?.remaining&&helper?.team?.remaining?
    skillOptions(data.facts,helper.team.skills):[];
  const opinions=focusOptions.flatMap(focus=>data!.choices.filter(c=>
    c.id!==lead?.id&&c.id!==helper?.id&&c.team?.remaining).flatMap(c=>
    skillOptions(data!.facts,c.team!.skills).filter(check=>check!==focus).map(check=>({focus,check,reviewer:c.id}))));
  const first=data?.teamLimit?undefined:opinions[0],valid=second?permitsReview([lead?.team,helper?.team,reviewer?.team],second,false)&&
    reviewer?.id!==lead?.id&&reviewer?.id!==helper?.id:true;
  const ready=!!(pair&&lead&&helper&&lead.id!==helper.id&&valid&&!busy&&!data?.reason&&!active&&!stale);
  const send=async(stop=false)=>{
    if(writing.current||!data||(!stop&&!ready)||(stop&&!active?.meeting))return;
    writing.current=true;wait(true);warn('');serial.current++;
    const requestId=crypto.randomUUID();
    try{
      if(stop&&active?.meeting){
        await request('agents/meetings',{type:'end',epoch,requestId,meetingId:active.meeting.id,expectedRevision:active.meeting.revision});
      }else{
        const command:TaskHelpCommand={taskId:id,taskRevision:revision,epoch,review:data.review,confirmed:true,
          requestId,lead:lead!.id,helper:helper!.id,...(second?{second}:{})};
        await request(path,command);
      }
      show(false);choose(undefined);
    }catch{
      warn('Could not confirm the request. Check the latest discussion in the Agent Hub.');
    }finally{writing.current=false;wait(false);refresh(n=>n+1);}
  };
  const decide=async(choice:DecisionCommand['choice'])=>{
    const d=active?.decision;
    if(writing.current||!d||!data)return;
    writing.current=true;wait(true);warn('');const seq=++serial.current;
    let checked=false;
    const command:DecisionCommand={epoch,taskId:id,taskRevision:revision,choice,requestId:crypto.randomUUID(),
      expectedRevision:d.revision,review:d.review,confirmed:true,...(choice==='later'?{laterMinutes:d.laterMinutes}:{})};
    try{
      // A connection can drop after admission. Read the same decision before offering another change.
      try{await request(path+'/decision',command);}catch{ /* The saved version below is authoritative. */ }
      const value=await request<TaskHelpView>(path+'?'+new URLSearchParams({taskId:id,taskRevision:String(revision)}));
      if(seq!==serial.current||value.epoch!==epoch||value.taskId!==id||value.taskRevision!==revision)return;
      checked=true;
      set(value);
      decisionChanged?.();
      const saved=value.activity?.decision;
      if(!saved || saved.review!==command.review || saved.revision!==command.expectedRevision+1 ||
        (choice==='later'?saved.state!=='later':saved.choice!==choice))
        warn('The review changed or this choice wasn’t saved. Check the latest answer.');
    }catch{if(seq===serial.current){set(undefined);warn('Couldn’t confirm this choice. Reconnect to check the saved review.');}}
    finally{writing.current=false;wait(false);if(!checked)refresh(n=>n+1);}
  };
  const role=(kind:'lead'|'helper')=><label>{kind==='lead'?'Lead':'Specialist'}
    <select disabled={busy} value={pair?.[kind]??''} onChange={e=>{
      if(!pair||!data)return;
      const other=kind==='lead'?'helper':'lead',next=e.target.value;
      choose({...pair,second:undefined,[kind]:next,[other]:pair[other]===next?pair[kind]:pair[other]});
    }}>{data?.choices.map(c=><option key={c.id} value={c.id}>{c.name}{data.choices.some(a=>a.id!==c.id&&a.name===c.name)?' · '+c.position:''}</option>)}</select>
  </label>;
  const initialPair=data?pick(data):undefined;
  const faces=initialPair && [initialPair.lead,initialPair.helper].map(id=>snapshot.records?.agent.find(a=>a.id===id)?.value.appearance);
  return <div className="task-help">
    {backToTasks && (active||stale||data?.reason) && <h3 dir="auto">{task.value.title}</h3>}
    {available && !backToTasks && !active && data && !data.reason &&
      <button type="button" className="request-task-help" onClick={()=>{choose(pick(data));show(true);warn('');}}>
        <span className="help-faces" aria-hidden="true">{faces?.every(Boolean)?faces.map((face,i)=>
          <SquareLynx key={i} appearance={face!} size="roster" accessibility={{mode:'decorative'}}/>):<Users size={17}/>}</span>Ask The Team</button>}
    {(!open||backToTasks&&active) && problem && <p role="alert">{problem}</p>}
    {active && <section aria-label="Team advice">
      <div className="task-help-partners"><Sparkles size={17}/><strong>{active.lead} + {active.helper}{active.second && ' + '+active.second.reviewerName}</strong></div>
      {active.state==='finished' && active.answer ? <>
        {active.decision?<ReviewChoice key={[active.decision.review,active.decision.revision,active.decision.state].join('/')}
          active={active} timezone={snapshot.layout.value.timezone} busy={busy} choose={choice=>void decide(choice)}/>
          :<p className="task-help-answer">{active.answer}</p>}
        {!active.second && !!active.exchange?.length && <details><summary>Read The Exchange</summary>
          {active.exchange.map((line,i)=><p key={i}><b>{line.name}</b> {line.text}</p>)}
        </details>}
      </> : <>
        <p role="status">{active.state==='queued'?'Review requested.':pending?
          (active.speaker?active.speaker+' has the next turn.':'The team is reviewing this task.'):
          active.state==='paused'?'Review paused in the Agent Hub.':active.state==='stopped'?'Review ended. No changes were made.':active.message}</p>
        {active.meeting && <button type="button" disabled={busy} onClick={()=>void send(true)}>Stop Review</button>}
      </>}
      {active.second && <details className="opinion-receipt">
        <summary>Second Opinion · {active.replies??0} Of 4 Replies</summary>
        <p>{reviewReasons[active.second.reason]} · {Math.round((active.deadline-active.second.startedAt)/60000)} min limit</p>
        <ul>{active.second.slots.map((slot,i)=><li key={i}><strong>{slot.name}</strong>
          <span>{i===0?'Lead':reviewSkills[i===1?active.second!.focus:active.second!.check].name}</span>
          <small>{slot.used}/{slot.limit} used</small></li>)}</ul>
        <small>Review slots used in the 24 hours up to this request. Read-only advice.</small>
        {active.exchange?.map((line,i)=><p key={i} dir="auto"><b>{line.name}</b> {line.text}</p>)}
      </details>}
    </section>}
    {(backToTasks?!active:open) && <RequestFrame inline={!!backToTasks} close={()=>{if(!busy){show(false);choose(undefined);}}}>
      <div className="task-consult">
        {problem && <p role="alert">{problem}</p>}
        {stale||data?.reason||active ? <>
          <p role="status">{active?'This task already has a review.':data?.reason??'The task or team changed. Check the latest details before continuing.'}</p>
          <button type="button" onClick={()=>{if(backToTasks)backToTasks();else{show(false);choose(undefined);refresh(n=>n+1);}}}>
            {backToTasks?'Choose Another Task':'Back To Today'}</button>
        </>:data && <>
          {pair && second && reviewer ? <div className="review-roster">
            <div>
              <Person person={lead} snapshot={snapshot} compact/>
              {role('lead')}
            </div>
            <div>
              <Person person={helper} snapshot={snapshot} compact/>
              {role('helper')}
              <label>{helper?.name} Checks<select disabled={busy} value={second.focus} onChange={e=>
                choose({...pair,second:opinions.find(o=>o.focus===e.target.value&&o.reviewer===reviewer.id)??opinions.find(o=>o.focus===e.target.value)})}>
                {[...new Set(opinions.map(o=>o.focus))].map(k=><option value={k} key={k}>{reviewSkills[k].name}</option>)}
              </select></label>
            </div>
            <div>
              <Person person={reviewer} snapshot={snapshot} compact/>
              <label>Second Specialist<select disabled={busy} value={reviewer.id} onChange={e=>
                choose({...pair,second:opinions.find(o=>o.focus===second.focus&&o.reviewer===e.target.value)})}>
                {data.choices.filter(c=>opinions.some(o=>o.focus===second.focus&&o.reviewer===c.id)).map(c=>
                  <option value={c.id} key={c.id}>{c.name}{data.choices.some(a=>a.id!==c.id&&a.name===c.name)?' · '+c.position:''}</option>)}
              </select></label>
              <label>{reviewer.name} Checks<select disabled={busy} value={second.check}
                onChange={e=>choose({...pair,second:opinions.find(o=>o.focus===second.focus&&o.reviewer===reviewer.id&&o.check===e.target.value)})}>
                {opinions.filter(o=>o.focus===second.focus&&o.reviewer===reviewer.id).map(o=>
                  <option key={o.check} value={o.check}>{reviewSkills[o.check].name}</option>)}
              </select></label>
            </div>
          </div>:<div className="task-consult-pair">
            <div><Person person={lead} snapshot={snapshot}/>{role('lead')}</div>
            <ArrowRight size={21}/>
            <div><Person person={helper} snapshot={snapshot}/>{role('helper')}</div>
          </div>}
          {pair && first ? <div className="review-picker">
            <label><input type="checkbox" checked={!!second} disabled={busy} onChange={e=>choose({...pair,second:e.target.checked?first:undefined})}/>
              Add A Second Opinion</label>
            {second && <p>{lead?.name} compares both ideas. One slot each, even if stopped.</p>}
          </div>:data.teamLimit?<p>Resolve an open second opinion to make room for another. A pair can still help.</p>:
            data.choices.some(c=>c.team)?<details className="review-why"><summary>Why Only Two?</summary>
            <p>All three people need a free slot. The specialists need two different skills. Set Second Opinions in each agent’s profile.</p></details>:
            <p>Get one next step from your lead and a specialist.</p>}
          <div className="task-consult-facts"><strong>{data.facts.title}</strong>
            {data.facts.step && <p>{data.facts.step}</p>}
            <small>{[data.facts.total?data.facts.completed+'/'+data.facts.total+' done':'',
              data.facts.estimateMinutes?data.facts.estimateMinutes+' min':'',data.facts.due?'Due '+data.facts.due:'',
              data.facts.dependencies?data.facts.dependencies+' dependencies':''].filter(Boolean).join(' · ')}</small>
          </div>
          <p><Shield size={16}/> Only these details. No notes, files or edits.</p>
          <p><Clock3 size={16}/> Up to {second?4:3} AI replies · {Math.min(lead?.minutes??6,helper?.minutes??6,reviewer?.minutes??9)} min · Saved in Hub</p>
          <div className="button-row"><button type="button" disabled={busy} onClick={()=>backToTasks?backToTasks():show(false)}>Cancel</button>
            <button type="button" className="primary" disabled={!ready} onClick={()=>void send()}>{busy?'Checking…':'Start Review'}</button>
          </div>
        </>}
      </div>
    </RequestFrame>}
  </div>;
}
