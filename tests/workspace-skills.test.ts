import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { Store } from '../apps/service/store.js';
import { agentModules } from '../packages/domain/agent-capabilities.js';
import { agentSchema, blankRecord } from '../packages/domain/workspace-records.js';
import { workspaceSkills, editMode, applySkillProposal, proposeSkillRule, editRulesSchema, needsEditReview, writeSkills } from '../packages/domain/workspace-skills.js';

test('shared skills map to existing capabilities, including combined scopes', () => {
  assert.deepEqual(Object.keys(workspaceSkills).sort(), [...agentModules].sort());
  const rules = editRulesSchema.parse({default:'ask',skills:{home:'automatic',calendar:'automatic'}});
  assert.equal(editMode(rules, 'calendar'), 'automatic');
  assert.equal(needsEditReview(undefined, rules, 'records.save', {kind:'layout'}), true);
  assert.equal(needsEditReview(rules, undefined, 'calendar.save', {}), false);
  assert.deepEqual(writeSkills('records.save', {kind:'routine'}), ['tasks']);
  assert.deepEqual(writeSkills('profile.update', {}), ['profile','tasks']);
  assert.equal(needsEditReview(undefined, undefined, 'unsupported', {}), true);
  assert.throws(() => editRulesSchema.parse({default:'ask',skills:{extra:'automatic'}}));
  assert.throws(() => editRulesSchema.parse({default:'allow',skills:{}}));
});

test('only a complete single rule may be offered for an existing skill', () => {
  const access = {tasks:'edit', inbox:'read'} as const;
  for (const text of ['Ask before editing tasks after 5','Turn off tasks and inbox','Send to someone',
    'Ask before editing tasks for Sam', 'Turn off calendar','Use automatic for inbox','Turn off tasks?','Allow a purchase']) {
    assert.equal(proposeSkillRule(text,true,access), undefined);
  }
  const request = 'Ask before editing tasks.';
  assert.equal(proposeSkillRule(request,false,access),undefined);
  const proposal = proposeSkillRule(request,true,access)!;
  const design = applySkillProposal({access},proposal);
  assert.equal(editMode(design.editRules,'tasks'),'ask');
  assert.deepEqual(design.access,access);
  assert.equal(applySkillProposal({access:{}}, proposal).editRules, undefined);
  assert.equal(applySkillProposal({access},proposeSkillRule('turn off inbox',true,access)!).access?.inbox,undefined);
  assert.equal(access.inbox,'read');
});

test('the saved rule survives reopening the original store without modifying a sibling design', () => {
  const dir = mkdtempSync(join(tmpdir(),'skills-save-'));
  let store = new Store(dir);
  try {
    const ids = ['Planner','Coach'].map((name, index) => {
      const id = 'agent:' + randomUUID();
      const payload = agentSchema.parse({...blankRecord('agent','UTC'), name, position:name, access:{tasks:'edit'},
        ...(!index ? {editRules:{default:'ask',skills:{tasks:'automatic'}}} : {})});
      store.mutate(store.session().deviceId,{requestId:randomUUID(),epoch:store.epoch,kind:'agent',entityId:id,expectedRevision:0,payload});
      return id;
    });
    store.close();
    store = new Store(dir);
    assert.deepEqual(store.readEntity('agent',ids[0])!.value.editRules,{default:'ask',skills:{tasks:'automatic'}});
    assert.equal(store.readEntity('agent',ids[1])!.value.editRules, undefined);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});
