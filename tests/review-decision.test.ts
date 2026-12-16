import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReply, compareAdvice, decisionTiming, reviewDecisionCommand } from '../packages/domain/review-decision.js';

test('only clear, separate agreement markers from both participants can omit a decision',()=>{
  for(const a of ['AGREE','CHANGE','ASK','change','AGREE!',''])for(const b of ['AGREE','ASK','CHANGE','AGREE later','']){
    const result=compareAdvice('Set up. ',a+'\r\nA concrete check.',b+'\nA concrete answer.');
    assert.equal(!result.reason,a==='AGREE'&&b==='AGREE');
  }
  assert.equal(compareAdvice('First','CHANGE\nSecond','AGREE\nThird').reason,'difference');
  assert.equal(compareAdvice('First','CHANGE\nSecond','ASK\nWhich one?').reason,'question');
  for(const raw of ['AGREE',' AGREE\nASK\nAnother line','AGREE\n','A quote\nAGREE','AGREE\n'+'x'.repeat(1600)])
    assert.equal(checkReply(raw).status,'unknown');
  assert.equal(compareAdvice('  ','AGREE\nOK','AGREE\nOK').reason,'uncertain');
});

test('a reminder adapts to impact and keeps at least five minutes to decide',()=>{
  const now=Date.parse('2027-01-08T12:00Z'),task={priority:'normal' as const,due:'2027-01-08'};
  for(const m of [0,1,4,5,6,9,10,14,15,29,30,31,120,239,240,241,719]){
    const dueTime=new Date(now+m*60000).toISOString().slice(11,16);
    const result=decisionTiming({...task,dueTime},'UTC',now);
    assert.equal(result.priority,m<=30?'urgent':m<=240?'important':'normal');
    if(m<=5)assert.equal(result.laterMinutes,undefined);
    else assert.equal(result.laterMinutes,Math.min(m-5,m<=30?10:m<=240?30:90));
  }
  assert.equal(decisionTiming({...task,priority:'high'},'UTC',now).laterMinutes,30);
  assert.equal(decisionTiming({...task,dueTime:'11:59'},'UTC',now).laterMinutes,10);
});

test('transition gaps and overlaps do not create false time to defer',()=>{
  for(const [due,dueTime] of [['2026-03-08','02:15'],['2026-11-01','01:30']])
    assert.deepEqual(decisionTiming({priority:'high',due,dueTime},'America/Los_Angeles',0),
      {priority:'urgent',timing:'Check Deadline'});
});

test('owner decision inputs reject free-form instructions and implicit postponements',()=>{
  const q={epoch:crypto.randomUUID(),requestId:crypto.randomUUID(),expectedRevision:0,taskId:'t',taskRevision:1,
    confirmed:true,review:'a'.repeat(64),choice:'owner'};
  for(const change of [{confirmed:false},{run:true},{choice:'execute'},{choice:'later'},{choice:'later',laterMinutes:91},{laterMinutes:10}])
    assert(!reviewDecisionCommand.safeParse({...q,...change}).success);
  assert(reviewDecisionCommand.safeParse({...q,choice:'later',laterMinutes:10}).success);
});
