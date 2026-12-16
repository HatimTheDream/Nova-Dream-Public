import { useEffect, useMemo, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { RecentHelp } from '../../../packages/domain/task-help';
import { readLocal, request, saveLocal } from './api';
import { Sparkles, X } from './icons';
import { TaskHelpPanel } from './TaskHelpPanel';
import { Dialog } from './ui';

const identity=(i:RecentHelp)=>JSON.stringify([i.taskId,i.taskRevision,i.at]);
export function useRecentTaskHelp(snapshot:Snapshot,minute:number,visible:boolean,focusedId?:string,relatedId?:string,followingReply?:ReadonlySet<string>) {
  const {deviceId,epoch}=snapshot;
  const key='e3:task-help-hidden:'+deviceId+':'+epoch;
  const [items,keep]=useState<{key:string;rows:RecentHelp[]}>();
  const [show,open]=useState<{key:string;entry:RecentHelp}>();
  const [refresh,read]=useState(0);
  const [dismissed,hide]=useState<{key:string;ids:string[]}>();
  const recent=items?.key===key?items.rows:[];
  const opened=show?.key===key?show.entry:undefined;
  const hidden=useMemo(()=>{
    if(dismissed?.key===key)return dismissed.ids;
    const ids=readLocal<unknown>(key);
    return Array.isArray(ids)?ids.filter(i=>typeof i==='string').slice(0,8):[];
  },[dismissed,key]);
  const eligible=!!snapshot.records?.agent?.length;
  useEffect(()=>{
    if(!eligible||!visible)return;
    const c=new AbortController();
    void request<{epoch:string;items:RecentHelp[]}>('agents/task-help/recent',undefined,c.signal)
      .then(data=>{if(!c.signal.aborted)keep({key,rows:data.epoch===epoch&&Array.isArray(data.items)?data.items:[]});})
      .catch(()=>{if(!c.signal.aborted)keep(undefined);});
    return ()=>c.abort();
  },[epoch,key,deviceId,eligible,minute,visible,focusedId,refresh]);
  if(!eligible)return null;
  const taskFor=(i:RecentHelp)=>snapshot.tasks.find(t=>t.id===i.taskId&&t.revision===i.taskRevision&&!t.value.trashed);
  const matches=(i:RecentHelp)=>!!taskFor(i) && (i.priority?
    i.taskId!==focusedId || followingReply?.has(i.taskId):
    (followingReply?.has(i.taskId) ? i.state!=='finished' : i.taskId!==focusedId) && !hidden.includes(identity(i)));
  const waiting=recent.filter(matches);
  const entry=opened??waiting[0],task=entry&&taskFor(entry);
  const close=()=>{open(undefined);read(n=>n+1);};
  if(!entry||!task)return opened?<Dialog title="Team Review" close={close} size="choice">
    <p>The original task or review changed. Check the Agent Hub for the saved conversation.</p>
  </Dialog>:null;
  const dismiss=()=>{
    const ids=[identity(entry),...hidden].slice(0,8);
    hide({key,ids});saveLocal(key,ids);close();
  };
  const related=task.id===relatedId&&!entry.priority;
  const questions=waiting.filter(i=>i.priority),position=questions.findIndex(i=>identity(entry)===identity(i));
  const next=questions[(position+1)%questions.length];
  const more=questions.length-1;
  return <div className={related?'recent-help related':'recent-help'} data-priority={entry.priority}>
    <button className={'focus-row '+(entry.priority?'gold':'leaf')} onClick={()=>open({key,entry})}>
      <span><Sparkles size={18}/></span>
      <span><small>{entry.priority?['Your Call',entry.timing,more>0?'+'+more+' More':''].filter(Boolean).join(' · '):
        entry.state==='finished'?'Team Advice Ready':entry.state==='paused'?'Review Paused':'Team Reviewing'}</small>
        {!related && <strong>{task.value.title}</strong>}</span></button>
    {!entry.priority&&<button aria-label="Hide this review from Today" onClick={dismiss}><X size={16}/></button>}
    {opened && <Dialog title="Team Review" close={close} size="choice">
      <strong>{task.value.title}</strong>
      <TaskHelpPanel onlyReceipt snapshot={snapshot} minute={minute} task={task} key={identity(entry)} decisionChanged={()=>read(n=>n+1)}/>
      {next && identity(next)!==identity(entry)&&<button type="button" onClick={()=>open({key,entry:next})}>Next Decision</button>}
      {entry.priority?<button type="button" onClick={close}>Back To Today</button>:<button onClick={dismiss}>Hide From Today</button>}
    </Dialog>}
  </div>;
}
