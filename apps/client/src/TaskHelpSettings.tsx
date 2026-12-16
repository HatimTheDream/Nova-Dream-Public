import type { AgentActivityPreferences } from '../../../packages/domain/agent-activity';
import { automaticSkills, reviewSkills, skillKeys, type ReviewRule, type ReviewSkill } from '../../../packages/domain/review-skills';
import './task-help.css';

type Preferences=AgentActivityPreferences;
type Role=NonNullable<Preferences['taskHelp']>;
const roles:Record<Role,string>={off:'Off',ask:'Only When Asked',lead:'Lead Reviews',support:'Help A Lead',either:'Lead Or Help'};
export function taskHelpLabel(value:Preferences){
  return value.initiative==='proactive'||value.taskHelp==='off'?roles[value.taskHelp??'ask']:roles.ask;
}
export function TaskHelpSettings({draft,busy,change}:{draft:Preferences;busy:boolean;change:(value:Partial<Preferences>)=>void}){
  const proactive=draft.initiative==='proactive',role=draft.taskHelp??'ask';
  const automatic=proactive&&!['ask','off'].includes(role);
  const team=draft.secondOpinion;
  const rule=(value:Partial<ReviewRule>)=>change({secondOpinion:{when:'ask',limit:1,skills:[],...team,...value}});
  const skillMode=(key:ReviewSkill,mode:string)=>{
    if(!team)return;
    const skills=skillKeys.filter(k=>k===key?mode!=='off':team.skills.includes(k));
    const enabled=automaticSkills(team);
    rule({skills,automatic:skills.filter(k=>k===key?mode==='auto':enabled.includes(k))});
  };
  const participation=(taskHelp:Role)=>{
    const keep=taskHelp!=='off' && team;
    change({taskHelp,...(team?{secondOpinion:keep?{...team,when:taskHelp==='ask'?'ask':team.when,
      automatic:automatic && ['support','either'].includes(role) && ['support','either'].includes(taskHelp)?automaticSkills(team):[]}:undefined}:{})});
  };
  return <fieldset className="task-consult-settings" disabled={busy}><legend>Task Help</legend>
    <div className="task-consult-fields">
      <label>Participation<select value={proactive||role==='off'?role:'ask'} onChange={e=>participation(e.target.value as Role)}>
        {(Object.keys(roles) as Role[]).filter(r=>proactive||['off','ask'].includes(r)).map(r=><option key={r} value={r}>{roles[r]}</option>)}
      </select></label>
      {role!=='off' && <label>Review Limit<select value={draft.helpMinutes??6} onChange={e=>change({helpMinutes:Number(e.target.value) as Preferences['helpMinutes']})}>
        {[3,6,9].map(n=><option key={n} value={n}>{n} Minutes</option>)}
      </select></label>}
    </div>
    <p>{role==='off'?'Skip task reviews. General discussions follow the initiative setting.':
      automatic?'Auto-review high-priority work due today or overdue. Pick roles for manual reviews.':
      'Join only when you ask in Today or the Hub. Choose Proactive to allow automatic reviews.'}</p>
    {role!=='off' && <>
      <p>Tasks access required. Only title, next step, progress, timing and dependency count are shared.</p>
      <div className="task-consult-fields review-rules">
        <label>Second Opinions<select value={team?(automatic?team.when:'ask'):'off'} onChange={e=>e.target.value==='off'?
          change({secondOpinion:undefined}):rule({when:e.target.value as ReviewRule['when'],automatic:[]})}>
          <option value="off">Off · Pairs Only</option>
          <option value="ask">When I Ask</option>
          {automatic && <option value="complex">Also For Complex Tasks</option>}
        </select></label>
        {team && <label>Limit Per 24 Hours<select value={team.limit} onChange={e=>rule({limit:Number(e.target.value)})}>
          {[1,2,3,4].map(n=><option key={n} value={n}>{n} {n===1?'Review':'Reviews'}</option>)}
        </select></label>}
      </div>
      {team?<div className="review-offers">
        <strong>Skills To Offer</strong>
        {automatic && role!=='lead' && team.when==='complex'?<div className="review-skill-modes">
          {skillKeys.map(key=><label key={key} title={reviewSkills[key].instruction}>{reviewSkills[key].name}
            <select value={!team.skills.includes(key)?'off':automaticSkills(team).includes(key)?'auto':'ask'}
              onChange={e=>skillMode(key,e.target.value)}>
              <option value="off">Off</option><option value="ask">When Asked</option><option value="auto">Automatic</option>
            </select>
          </label>)}
        </div>:<div>{skillKeys.map(key=><button type="button" key={key} aria-pressed={team.skills.includes(key)}
          onClick={()=>skillMode(key,team.skills.includes(key)?'off':'ask')}
          title={reviewSkills[key].instruction}>{reviewSkills[key].name}</button>)}</div>}
        <p>{team.skills.length?'One skill per specialist.':'Without a skill this agent can only lead.'} Three opt-ins, four replies max. Stopped reviews count.</p>
        {automatic && team.when==='complex' && <p>{role!=='lead' && !automaticSkills(team).length?'All specialist skills are off or by request. ':''}Auto reviews need a dependency, 45+ minutes or four steps left. Daily limits apply.</p>}
      </div>:<p>Two people, up to three replies. The shortest time limit applies.</p>}
    </>}
  </fieldset>;
}
