import { useEffect, useRef, useState } from 'react';
import type { HostScheduleChange, HostScheduleList, HostScheduleRow, HostScheduleResult, HostRun } from '../../../packages/domain/host-schedules';
import { request } from './api';
import { CalendarDays, ChevronDown, Clock3, Link2, RefreshCw } from './icons';
import './host-schedules.css';

const path='agent-routines/schedules';
const showAt=(ms:number,timezone?:string)=>{
  try {
    return new Intl.DateTimeFormat(undefined,{timeZone:timezone,month:'short', day:'numeric',hour:'numeric',
      minute:'2-digit',timeZoneName:'short'}).format(new Date(ms));
  } catch { return 'Check the host clock'; }
};
const outcome={ok:'Completed',error:'Needs Attention',skipped:'Skipped',unknown:'Check Host'};
const result={
  linked:'Profile link updated. OpenClaw still runs this job.',
  confirmed:'Checked the saved schedule on OpenClaw.',
  original:'Already reviewed. Check the latest schedule below.',
  uncertain:'The change is unconfirmed. Check the original job before making another change.',
};

type PanelProps={agentId?:string};
type Review={id:string;host:string;revision:string;action:'link'|'time'|'switch';value:string;agentRevision?:number};
type Runs={id:string;review:string;rows:HostRun[]};
function describe(row:HostScheduleRow,enabled:boolean) {
  if(row.awaiting)return 'Checking Change';
  if(row.running)return 'Running';
  if(!row.enabled)return 'Paused';
  if(!enabled)return 'Host Paused';
  if(row.lastStatus==='error')return 'Needs Attention';
  return 'Scheduled';
}

/** Both views read and change the same source. No cloned routines or local execution timers. */
export function HostSchedulesPanel({agentId}:PanelProps) {
  const [open,setOpen]=useState(false),[state,setState]=useState<HostScheduleList>();
  const [selected,select]=useState(''),[review,stage]=useState<Review>(),[history,setHistory]=useState<Runs>();
  const [notice,tell]=useState(''),[error,warn]=useState(''),[waiting,wait]=useState(false),[loading,load]=useState(false);
  const [limit,show]=useState(5),[query,search]=useState('');
  const active=useRef(0),saving=useRef(false),controller=useRef<AbortController|null>(null);
  const reload=async()=>{
    if(saving.current)return;
    const sequence=++active.current;
    controller.current?.abort();
    const signal=(controller.current=new AbortController()).signal;
    load(true);warn('');
    try{
      const next=await request<HostScheduleList>(path+(agentId?'?agentId='+encodeURIComponent(agentId):''),undefined,signal,30000);
      if(sequence!==active.current)return;
      setState(next);
      setHistory(h=>h && next.jobs.some(j=>j.id===h.id && j.review===h.review)?h:undefined);
    }catch{
      if(sequence===active.current){setState(undefined);setHistory(undefined);warn('Schedules unavailable. Check the OpenClaw connection and refresh.');}
    }finally{if(sequence===active.current)load(false);}
  };
  useEffect(()=>{
    if(!open)return;
    const visible=()=>{if(!document.hidden)void reload();};
    visible();document.addEventListener('visibilitychange',visible);
    window.addEventListener('focus',visible);
    return ()=>{active.current++;controller.current?.abort();window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible);};
  },[open,agentId]);

  const row=state?.jobs.find(j=>j.id===selected);
  const agent=(id?:string)=>state?.agents.find(a=>a.id===id);
  const stillAllowed=review?.action==='link' ? state?.editable && (!review.value||agent(review.value)?.revision===review.agentRevision) :
    review?.action==='time'?row?.canRetime:row?.canSwitch;
  const valid=!!(stillAllowed && review && row && state && review.host===state.host && row.id===review.id && row.review===review.revision);
  const filtered=state?.jobs.filter(j=>[j.name,j.nativeAgent,agent(j.agentId)?.name,j.schedule].join(' ').toLowerCase().includes(query.trim().toLowerCase()))??[];
  const begin=(item:HostScheduleRow,action:Review['action'])=>{
    if(!state || saving.current)return;
    stage({host:state.host,id:item.id,revision:item.review,action,agentRevision:agent(item.agentId)?.revision,
      value:action==='time' ? item.time??'' : action==='link' ? item.agentId??'' : String(!item.enabled)});
    tell('');warn('');
  };
  const historyFor=async(item:HostScheduleRow)=>{
    if(!state||saving.current)return;
    const sequence=++active.current;
    const signal=(controller.current=new AbortController()).signal;
    load(true);warn('');
    try{
      const args=new URLSearchParams({host:state.host,jobId:item.id,review:item.review});
      const runs=await request<HostRun[]>(path+'/history?'+args,undefined,signal);
      if(active.current===sequence)setHistory({rows:runs,review:item.review,id:item.id});
    }catch{if(active.current===sequence)warn('Could not confirm this history. Refresh to check the original job.');}
    finally{if(active.current===sequence)load(false);}
  };
  const save=async()=>{
    if(!state || !row || !review || !valid || loading || saving.current || !state.editable)return;
    const candidate=agent(review.value);
    if(review.action==='link' && review.value && !candidate || review.action==='time' && (!review.value||review.value===row.time))return;
    const base={epoch:state.epoch,host:state.host,requestId:crypto.randomUUID(),jobId:row.id,review:review.revision};
    const command:HostScheduleChange=review.action==='link'
      ? {...base,action:'link',agent:candidate?{id:candidate.id,revision:candidate.revision}:null}
      : review.action==='switch' ? {...base,action:'switch',enabled:!row.enabled,confirmed:true}
      : {...base,action:'time',time:review.value,confirmed:true};
    const sequence=++active.current;
    saving.current=true;wait(true);warn('');tell('');
    try{
      const saved=await request<HostScheduleResult>(path,command,undefined,45000);
      if(active.current===sequence)tell(saved.jobId===row.id ? result[saved.status] : result.uncertain);
    }catch{
      if(active.current===sequence)tell('Could not confirm this change. Check the latest job and the host permission before trying again.');
    }finally{
      saving.current=false;
      if(active.current===sequence){wait(false);stage(undefined);setHistory(undefined);await reload();}
    }
  };
  return <section className="host-schedules" aria-label="OpenClaw schedules">
    <div className="host-schedules-heading">
      <button type="button" aria-expanded={open} disabled={waiting} onClick={()=>{setOpen(!open);stage(undefined);select('');setState(undefined);setHistory(undefined);tell('');warn('');}}>
        <span className="schedule-sign"><CalendarDays size={20}/></span><span>OpenClaw Schedules
          <small>{open && state ? state.jobs.length+' '+(state.jobs.length===1?'job':'jobs')+(state.enabled?'':' · Host Paused')
            : agentId?'Check linked jobs':'Check the connected host'}</small></span>
        <ChevronDown size={17}/>
      </button>
      {open && <button type="button" aria-label="Refresh OpenClaw schedules" disabled={loading||waiting} onClick={()=>void reload()}><RefreshCw size={18}/></button>}
    </div>
    {open && <>
      {notice && <p role="status">{notice}</p>}
      {(loading||waiting) && <p role="status">{waiting?'Checking the original job…':'Checking OpenClaw…'}</p>}
      {error && <p role="alert">{error}</p>}
      {state && <>
        {!state.enabled && <p>Scheduling is off on this host. Saved jobs stay here for review.</p>}
        {!state.jobs.length && <p>{agentId?'No linked jobs. Link one under Manage Routines.':state.editable?'No saved jobs on this host.':'No linked jobs available.'}</p>}
        {state.jobs.length>5 && <input type="search" aria-label="Find a schedule" placeholder="Find a schedule" value={query} disabled={waiting||!!review}
          onChange={e=>{search(e.target.value);show(5);select('');}}/>}
        {review && !valid && <div role="alert">The source changed. Review the latest job before editing.
          <button type="button" onClick={()=>stage(undefined)}>Dismiss Review</button></div>}
        {!filtered.length && !!state.jobs.length && <p>No matching jobs.</p>}
        {filtered.slice(0,limit).map(item=>{
          const expanded=selected===item.id;
          const info=describe(item,state.enabled);
          const profile=agentId ? undefined : agent(item.agentId);
          return <article key={item.id}>
            <button type="button" className="host-job" aria-expanded={expanded} disabled={waiting||!!review} onClick={()=>{
              select(expanded?'':item.id);setHistory(undefined);tell('');warn('');
            }}>
              <span><strong className="preserve-case">{item.name}</strong><small>{item.schedule.replaceAll('_',' ')}</small>
                {profile && <small className="host-job-profile"><Link2 size={14}/> {profile.name}</small>}
              </span>
              <span data-state={info}>{info}</span>
            </button>
            {expanded && <div className="host-job-detail">
              {item.nextAt!=null && <p><Clock3 size={16}/> Next · {showAt(item.nextAt,item.timezone)}</p>}
              {item.lastAt!=null && <p>Last · {showAt(item.lastAt,item.timezone)} · {outcome[item.lastStatus??'unknown']}</p>}
              <p>OpenClaw owns this job{item.nativeAgent?' · '+item.nativeAgent:''}.</p>
              {item.reason && <p>{item.reason}</p>}
              {!review && <div className="host-actions">
                {item.canRetime && <button type="button" disabled={loading||waiting} onClick={()=>begin(item,'time')}>Change Time</button>}
                {item.canSwitch && <button type="button" disabled={loading||waiting} onClick={()=>begin(item,'switch')}>{item.enabled?'Pause':'Resume'}</button>}
                {state.editable && !agentId && <button type="button" disabled={loading||waiting} onClick={()=>begin(item,'link')}>{profile?'Edit Link':'Link Profile'}</button>}
                {state.history && <button type="button" disabled={loading||waiting} onClick={()=>void historyFor(item)}>History</button>}
              </div>}
              {review && valid && <div className="host-confirm">
                {review.action==='link' ? <>
                  <label>Show On Profile<select disabled={waiting} value={review.value} onChange={e=>stage({...review,value:e.target.value,agentRevision:agent(e.target.value)?.revision})}>
                    <option value="">No Profile</option>
                    {state.agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
                  </select></label>
                  <p>Linked jobs also appear read-only on paired phones. OpenClaw keeps control.</p>
                </> : <>
                  {review.action==='time'?<>
                    <label>New Time<input type="time" aria-label="New Time" disabled={waiting} value={review.value} onChange={e=>stage({...review,value:e.target.value})}/></label>
                    <p>{review.value && item.time!==review.value ? 'Move the series from '+item.time+' to '+review.value : 'Choose a different time'} in {item.timezone?.replaceAll('_',' ')}. Keep the same days and offsets.</p>
                  </>:<p>{item.enabled?'Pause future runs of this job?':'Resume this job on its saved schedule? OpenClaw controls when it runs.'}</p>}
                  <p>Confirm to request OpenClaw management access for this change.</p>
                </>}
                <div className="host-actions">
                  <button type="button" onClick={()=>stage(undefined)} disabled={waiting}>Cancel</button>
                  <button type="button" className="primary" disabled={waiting||loading||
                    (review.action==='link' ? review.value===(item.agentId??'') : review.action==='time' && (!review.value||review.value===item.time))}
                    onClick={()=>void save()}>{review.action==='link'?'Save Link':review.action==='time'?'Confirm Time':item.enabled?'Confirm Pause':'Confirm Resume'}</button>
                </div>
              </div>}
              {!review && history?.id===item.id && history.review===item.review &&
                <div aria-label="Recent runs" role="group">
                  {!history.rows.length && <p>No recent runs.</p>}
                  {history.rows.map((run,i)=><p key={i}>{showAt(run.at,item.timezone)} · {outcome[run.status]}</p>)}
                </div>}
            </div>}
          </article>;
        })}
        {filtered.length>limit && <button type="button" disabled={waiting||!!review} onClick={()=>show(limit+10)}>Show More</button>}
      </>}
    </>}
  </section>;
}
