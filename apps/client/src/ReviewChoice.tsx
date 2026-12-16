import { useId, useState } from 'react';
import type { AdviceChoice, DecisionCommand } from '../../../packages/domain/review-decision';
import type { TaskHelpView } from '../../../packages/domain/task-help';
import { Clock3, Shield } from './icons';

type Props={
  active:NonNullable<TaskHelpView['activity']>;busy:boolean;timezone:string;
  choose:(choice:DecisionCommand['choice'])=>void;
};
export function ReviewChoice({active,busy,timezone,choose}:Props){
  const decision=active.decision!;
  const [selected,set]=useState<AdviceChoice|undefined>(decision.choice);
  const [open,toggle]=useState(false);
  const name=useId();
  const saved=decision.state==='saved',later=decision.state==='later';
  const picked=decision.options.find(o=>o.key===decision.choice);
  const check=active.exchange?.[2];
  const question=decision.reason==='question';
  const leadOption=decision.options.some(o=>o.key==='lead');
  const liveHeadline=decision.reason==='difference'?'Two Different Suggestions':
    question?'Your Call':'Review The Replies';
  return <div className="review-choice" data-priority={decision.state==='open'?decision.priority:undefined}>
    <div className="decision-heading" role="status">
      <strong>{saved?(picked?'Kept '+picked.name+'’s Advice':'You’ll Handle This'):
        later?'Returns '+new Date(decision.until!).toLocaleString(undefined,{timeZone:timezone,weekday:'short',hour:'numeric',minute:'2-digit'}):liveHeadline}</strong>
      {!saved&&!later&&decision.timing&&<small>{decision.timing}</small>}
    </div>
    {saved && !open ? <p dir="auto">{picked?.text??'No advice pinned. Your task stays as written.'}</p> :
      !later || open ? <>
        {decision.reason==='uncertain'&&<p>The team didn’t give a clear verdict. Check both replies before choosing.</p>}
        {(!open||!leadOption)&&active.answer && <p dir="auto"><b>{active.lead}</b> {active.answer}</p>}
        {check?.text && !decision.options.some(o=>o.key==='reviewer') && <p dir="auto"><b>{check.name}</b> {check.text}</p>}
      </> : <p>This question will come back here. No notification will be sent.</p>}
    {open && <fieldset disabled={busy}>
      <legend>Which Advice Should Stay Here?</legend>
      {decision.options.map(o=><label key={o.key}>
        <input name={name} type="radio" checked={selected===o.key} onChange={()=>set(o.key)}/>
        <span><strong>{o.name}{decision.options.some(other=>other.key!==o.key&&other.name===o.name)&&' · '+({helper:'Specialist',reviewer:'Reviewer',lead:'Lead'}[o.key])}</strong><span dir="auto">{o.text}</span></span>
      </label>)}
      <label><input name={name} type="radio" checked={selected==='owner'} onChange={()=>set('owner')}/>
        <span><strong>I’ll Handle It</strong><span>Keep my task as written.</span></span>
      </label>
      <small><Shield size={15}/> Saved in the Hub. Your task stays the same.</small>
    </fieldset>}
    <div className="decision-actions">
      {open?<button type="button" className="decision-save" disabled={busy||!selected||selected===decision.choice}
        onClick={()=>selected&&choose(selected)}>Save Choice</button>:
        <button type="button" disabled={busy} className={saved||later?'':'decision-save'} onClick={()=>toggle(true)}>
          {saved?'Change Choice':later?'Decide Now':'Review Options'}</button>}
      {open&&<button type="button" disabled={busy} onClick={()=>toggle(false)}>Close Options</button>}
      {!open&&!saved&&!later&&decision.laterMinutes && <button type="button" disabled={busy}
        title="Return to this question in Today" onClick={()=>choose('later')}>
        <Clock3 size={16}/>Back In {decision.laterMinutes} Min</button>}
    </div>
  </div>;
}
