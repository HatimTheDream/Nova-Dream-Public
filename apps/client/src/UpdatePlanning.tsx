import { useEffect, useId, useReducer, useState } from 'react';
import type { SoftwareUpdateStatus } from '../../../packages/domain/software-update';
import { estimateUpdate, type UpdateEstimate } from '../../../packages/domain/update-planning';
import { CalendarDays } from './icons';

const minute = 60_000;
const labels = {
  install:'Install', check:'Verify Update', restore:'Restore', verify:'Verify Restore', extra:'Extra Time',
  horizon:'Look Ahead', start:'Starts In', length:'Lasts For',
};
type Field = keyof typeof labels;
type Scenario = Record<Field,string> & {schedule:''|'free'|'block'};
const blank:Scenario = {install:'',check:'',restore:'',verify:'',extra:'',horizon:'',schedule:'',start:'',length:''};
export const timingExample:Scenario = {
  install:'4',check:'3',restore:'4',verify:'2',extra:'2',horizon:'60',schedule:'block',start:'8',length:'8',
};
type Preview = {estimate:UpdateEstimate; invalid?:Field; hint?:string};
const durations:Field[] = ['install','check','restore','verify','extra'];

/** Never manufacture a quiet snapshot. Only the proposed durations and the
 * explicitly hypothetical schedule come from the exercise. */
export function previewTiming(status:SoftwareUpdateStatus, now:number, values:Scenario):Preview {
  const baseline = estimateUpdate(status,now);
  const fields:Field[] = [...durations,'horizon'];
  if (values.schedule === 'block') fields.push('start','length');
  for (const field of fields) {
    const value = values[field], min = field === 'start' ? 0 : 1;
    if (value && (!/^\d{1,4}$/.test(value) || Number(value) < min || Number(value) > 1440))
      return {estimate:baseline,invalid:field,hint:labels[field] + ' needs whole minutes from ' + min + ' to 1,440.'};
  }
  if (!['free','block'].includes(values.schedule) || fields.some(field => !values[field])) return {estimate:baseline};
  const ms = (field:Field) => Number(values[field]) * minute;
  const coveredUntil = now + ms('horizon');
  const start = now + ms('start'), end = start + ms('length');
  if (values.schedule === 'block' && end > coveredUntil)
    return {estimate:baseline,invalid:'length',hint:'Keep the busy block inside the time you’re testing.'};
  if (durations.reduce((sum,field) => sum + ms(field),0) > 1440 * minute)
    return {estimate:baseline,hint:'Keep the total update and recovery time within 24 hours.'};
  return {estimate:estimateUpdate(status,now,{
    budget:{installMs:ms('install'),acceptanceMs:ms('check'),restoreMs:ms('restore'),recoveryCheckMs:ms('verify'),marginMs:ms('extra')},
    coveredUntil,commitments:values.schedule === 'block' ? [{start,end}] : [],
  })};
}

function title(report:UpdateEstimate) {
  if (report.decision === 'reconcile' || report.decision === 'review') return 'Review needed';
  if (report.reasons.includes('work')) return 'Work pending';
  if (report.reasons.includes('budget')) return 'Try an estimate';
  return 'Timing unknown';
}

const time = (at:number) => new Date(at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'});
const versions = (from:string | undefined, to:string) => from === to ? from + ' · unchanged' : (from || 'Unknown') + ' to ' + to;
const row = {display:'flex',flexWrap:'wrap',gap:'10px 12px',alignItems:'end'} as const;
const control = {flex:'1 1 7.25rem',minWidth:0,fontSize:'var(--text-secondary)',gap:5};
const input = {minWidth:0,minHeight:44,width:'100%',fontSize:'max(16px, var(--text-body))'};

export function TimingResult({estimate,now}:{estimate:UpdateEstimate;now:number}) {
  const {ordinaryMs,rollbackMs,reservedMs,start} = estimate;
  if (!ordinaryMs || !rollbackMs || !reservedMs || start === undefined && !estimate.reasons.includes('protected-time')) return null;
  const extraMs = reservedMs - ordinaryMs - rollbackMs;
  const gap = start === undefined ? 'No gap fits' : start === now ? 'Fits at the start' :
    'First gap in ' + (start - now) / minute + ' min';
  return <div style={{background:'var(--soft-violet)',borderRadius:12,padding:'12px 14px',overflowWrap:'anywhere'}}>
    <strong>{reservedMs / minute} min needed · {gap}</strong>
    <div aria-hidden="true" style={{display:'flex',height:7,gap:3,marginBlock:9,borderRadius:6,overflow:'hidden'}}>
      <span style={{flex:ordinaryMs,background:'var(--violet)'}}/>
      <span style={{flex:rollbackMs,background:'var(--gold)'}}/>
      <span style={{flex:extraMs,background:'var(--muted)'}}/>
    </div>
    <div>{ordinaryMs / minute} min update and checks · {rollbackMs / minute} min recovery · {extraMs / minute} min extra</div>
  </div>;
}

/** Local to this offer. No controller callbacks, persistence or background work. */
export function UpdatePlanning({status}:{status:SoftwareUpdateStatus}) {
  const [values,setValues] = useState(blank);
  const [expanded,setExpanded] = useState(false);
  const units = useId(), feedback = useId();
  const {installed,release} = status;
  const now = Date.now();
  const report = estimateUpdate(status,now);
  const [, redraw] = useReducer((revision:number) => revision + 1,0);
  // Expire a visible what-if result even if the next owner status poll is later.
  // This only redraws the panel. Reading status remains the parent's job.
  useEffect(() => {
    if (!expanded || report.expiresAt === undefined) return;
    const timer = window.setTimeout(redraw,Math.max(0,report.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expanded,report.expiresAt]);
  if (!release) return null;
  const {estimate,hint,invalid} = previewTiming(status,now,values);
  const sample = status.readiness?.activity;
  const allowed = report.reasons.includes('budget');
  const editing = Object.values(values).some(Boolean);
  const field = (name:Field) => <label key={name} style={control}>{labels[name]}
    <input type="number" inputMode="numeric" step={1} min={name === 'start' ? 0 : 1} max={1440}
      style={input} value={values[name]} autoComplete="off" aria-invalid={invalid === name || undefined}
      aria-describedby={invalid === name ? units + ' ' + feedback : units}
      onChange={event => setValues({...values,[name]:event.currentTarget.value})}/>
  </label>;
  return <details className="update-signals update-timing" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><strong><CalendarDays size={18} decorative/>Update Timing</strong><span>{title(report)}</span></summary>
    <dl aria-label="Installed and offered versions">
      <div><dt>Nova Dream</dt><dd>{versions(installed.novaVersion,release.novaVersion)}</dd></div>
      <div><dt>{installed.agent.name}</dt><dd>{versions(installed.agent.state === 'ready' ? installed.agent.version : undefined,release.agentVersion)}</dd></div>
    </dl>
    {sample && report.expiresAt !== undefined &&
      <p>Work checked at {time(sample.observedAt)}. Recheck by {time(report.expiresAt)}.</p>}
    {!allowed && <p role="status">{report.reasons.includes('activity')
      ? 'Reopen Software Update for a fresh work check.' : report.summary} Recovery time must fit in the same gap.</p>}
    {(allowed || editing) && <fieldset style={{gap:12,padding:'12px 14px',marginBlockEnd:12,
      fontSize:'var(--text-secondary)',lineHeight:1.5,border:'1px solid var(--line)',borderRadius:14,background:'var(--surface)'}}>
      <legend style={{fontWeight:600}}>What-If Estimate</legend>
      <div style={{...row,alignItems:'center'}}>
        <p style={{margin:0,flex:'1 1 15rem'}}><span id={units}>Use whole minutes.</span> These are your estimates. Nothing is saved, moved or installed.</p>
        <button type="button" className="compact-action" style={{minHeight:44}} onClick={() => setValues({...timingExample})}>Use Example</button>
        {editing && <button type="button" className="compact-action" style={{minHeight:44}} onClick={() => setValues(blank)}>Clear</button>}
      </div>
      <div style={row}>{durations.map(field)}</div>
      <div style={row}>
        {field('horizon')}
        <label style={{...control,flexBasis:'10.5rem'}}>Other Work
          <select style={input} value={values.schedule} autoComplete="off"
            onChange={event => setValues({...values,schedule:event.currentTarget.value as Scenario['schedule']})}>
            <option value="">Choose…</option>
            <option value="free">Assume free</option>
            <option value="block">One busy block</option>
          </select>
        </label>
        {values.schedule === 'block' && <>{field('start')}{field('length')}</>}
      </div>
      <div id={feedback} aria-live={expanded ? 'polite' : 'off'} aria-atomic="true">
        {hint || (allowed && editing && (estimate.reasons.includes('budget')
          ? 'Fill in all times and choose Other Work.' : <TimingResult estimate={estimate} now={now}/>))}
      </div>
    </fieldset>}
  </details>;
}
