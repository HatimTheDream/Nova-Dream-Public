import test from 'node:test';
import { defaultAgentActivityPreferences, reviewDraftNeedsConfirmation, restoreReviewDraft, type AgentActivityPreferences } from '../packages/domain/agent-activity.js';
import assert from 'node:assert/strict';
import { complexity, matchReview, permitsReview, reviewRule, skillKeys, type ReviewCandidate, type ReviewSkill } from '../packages/domain/review-skills';

const base={dependencies:0,completed:2,total:5};
const candidate=(id:string,skills:ReviewSkill[],remaining=1,when:'ask'|'complex'='complex'):ReviewCandidate=>
  ({id,team:{remaining,skills,when,limit:1}});
const lead=candidate('lead',[]);

test('complexity uses remaining steps, time and handoffs, not keywords in a title',()=>{
  assert.equal(complexity({...base,estimateMinutes:44}),undefined);
  assert.equal(complexity({...base,estimateMinutes:45}),'duration');
  assert.equal(complexity({...base,total:6}),'sequence');
  assert.equal(complexity({...base,dependencies:1,estimateMinutes:45}),'dependency');
});

test('review rules reject unbounded use, duplicate skills, unknown skills or unsolicited grants',()=>{
  const rule={when:'ask',limit:4,skills:skillKeys};
  assert(reviewRule.safeParse(rule).success);
  for(const change of [{limit:5},{limit:0},{limit:1.1},{skills:['start','start']},{skills:['external']},{write:true},{when:'always'}])
    assert(!reviewRule.safeParse({...rule,...change}).success);
});

test('every matched team has two complementary skills and three allowances',()=>{
  const facts={...base,dependencies:1,due:'2030-12-25'};
  const skills=[[],['handoff'],['timing'],['risk','handoff'],skillKeys] as ReviewSkill[][];
  let matches=0;
  for(const a of skills)for(const b of skills)for(const automatic of [true,false])for(const remaining of [0,1])for(const when of ['ask','complex'] as const) {
    const helpers=[candidate('A',a),candidate('B',b,remaining,when)];
    const result=matchReview(facts,lead,helpers,automatic);
    const possible=remaining && (!automatic||when==='complex') && a.some(i=>b.some(j=>i!==j));
    assert.equal(!!result,!!possible);
    if(!result)continue;
    matches++;
    const first=helpers.find(c=>c.id===result.helper)!,last=helpers.find(c=>c.id===result.second.reviewer)!;
    assert(permitsReview([lead.team,first.team,last.team],result.second,automatic));
    assert.equal(new Set([lead.id,first.id,last.id]).size,3);
    if(a.includes('handoff')&&b.includes('timing'))assert.deepEqual(result.second,{reviewer:'B',focus:'handoff',check:'timing'});
  }
  assert(matches>0);
});

test('automatic matching never fills a missing slot with the lead or an on-request helper',()=>{
  const eligible=[candidate(lead.id,skillKeys),candidate('A',skillKeys)];
  assert.equal(matchReview({...base,total:7},lead,eligible,true),undefined);
  assert.equal(matchReview(base,lead,[...eligible,candidate('B',skillKeys)],true),undefined);
  assert.equal(matchReview({...base,total:7},{id:'lead'},[...eligible,candidate('B',skillKeys)],true),undefined);
});

test('manual and automatic eligibility are evaluated independently for every offered skill',()=>{
  const f={...base,dependencies:1},a=candidate('A',['timing','start']),b=candidate('B',['risk','handoff']);
  a.team!.automatic=['start'];b.team!.automatic=['risk'];
  const manual=matchReview(f,lead,[a,b],false)!,automatic=matchReview(f,lead,[a,b],true)!;
  assert.equal(manual.second.focus,'handoff');
  assert.deepEqual(automatic,{helper:'A',second:{reviewer:'B',focus:'start',check:'risk'}});
  const offers=[lead.team,a.team,b.team];
  assert(permitsReview(offers,automatic.second,true));
  assert(!permitsReview(offers,{...automatic.second,focus:'timing'},true));
  assert(permitsReview(offers,{...automatic.second,focus:'timing'},false));
  b.team!.automatic=[];assert.equal(matchReview(f,lead,[a,b],true),undefined);
  for(const bad of [{automatic:['risk','risk']},{automatic:['start']},{when:'ask',automatic:['risk']}])
    assert.equal(reviewRule.safeParse({when:'complex',skills:['risk'],limit:2,...bad}).success,false);
});

test('a restored older draft cannot silently enable a skill or promote a lead to automatic specialist',()=>{
  const base:AgentActivityPreferences={...defaultAgentActivityPreferences(),initiative:'proactive',taskHelp:'support',
    secondOpinion:{when:'complex',limit:1,skills:['timing']}};
  const draft:AgentActivityPreferences={...base,secondOpinion:{when:'complex',limit:2,skills:['timing','risk']}};
  const restored=restoreReviewDraft(draft,base);
  assert(reviewDraftNeedsConfirmation(draft,base));
  assert(!reviewDraftNeedsConfirmation({...base,traits:'Brief answers'},base));
  assert(reviewDraftNeedsConfirmation({...base,dailyLimit:6},base));
  assert(reviewDraftNeedsConfirmation({...base,intervalMinutes:15},base));
  assert(!reviewDraftNeedsConfirmation({...base,secondOpinion:{...base.secondOpinion!,limit:2,automatic:['timing']}},base));
  assert.deepEqual(restored.secondOpinion?.skills,['timing','risk']);
  assert.deepEqual(restored.secondOpinion?.automatic,['timing']);
  for(const patch of [{taskHelp:'lead' as const},{initiative:'on-request' as const},{secondOpinion:undefined}]){
    assert.deepEqual(restoreReviewDraft(draft,{...base,...patch}).secondOpinion?.automatic,[]);
  }
  assert.equal(draft.secondOpinion?.automatic,undefined);
});
