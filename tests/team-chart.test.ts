import test from 'node:test';
import assert from 'node:assert/strict';
import type { HubAgent, HubMember } from '../packages/domain/agent-hub';
import { chartStatus, chartWork, matchedMember, roles, suggestRoles, validMatches } from '../apps/client/src/team-chart';

const planner: HubMember = {
  id: 'agent:13', revision: 2, name: 'Alex', position: 'Planner', appearance: null,
  archived: false, status: 'waiting-owner', reason: 'Review the booking.',
  work: { assignmentId: 'assignment:2', attemptId: 'attempt:6', kind: 'review', title: 'Booking' },
};
const plan = {
  id: 'assignment:2', revision: 3, updatedAt: '', deviceId: 'local',
  value: { title: 'Booking', brief: '', expectedOutput: '', agentId: planner.id, agentRevision: 2,
    projectId: 'shoot', due: '', state: 'planned' as const, archived: false },
};
const roster = [...Array.from({ length: 12 }, (_, index) => ({
  ...planner, id: 'agent:' + index, position: 'Other', work: undefined,
})), planner];

test('suggestions ignore names and paging, require review and never resolve ambiguous positions', () => {
  assert.equal(roles.length, 8);
  const matches = suggestRoles(roster);
  assert.deepEqual(matches, { planner: { id: planner.id, revision: 2 } });
  assert.equal(matchedMember(roster), undefined);
  assert.equal(matchedMember([...roster].reverse(), matches.planner), planner);
  assert.equal(validMatches(roster, { ...matches, coach: matches.planner }), false);
  assert.equal(validMatches(roster.slice(0, 12), matches), false);
  assert.equal(validMatches([{ ...planner, revision: 3 }], matches), false);
  assert.deepEqual(suggestRoles([...roster, { ...planner, id: 'other' }]), {});
  assert.equal(matchedMember([...roster, planner], matches.planner), undefined);
});

test('project context leaves the exact review intact and cannot substitute an unrelated attempt', () => {
  const before = JSON.stringify({ planner, plan });
  assert.deepEqual(chartWork(planner, [plan], 'shoot'), { participates: true, work: planner.work });
  assert.equal(chartWork(planner, [plan]).work?.attemptId, 'attempt:6');
  assert.deepEqual(chartWork(planner, [plan], 'other'), { participates: false, work: undefined });
  assert.equal(chartWork(planner, undefined).work, undefined);
  assert.equal(chartWork(planner, [{ ...plan, id: 'different' }]).work, undefined);
  assert.equal(chartWork({ ...planner, revision: 3 }, [plan]).work, undefined);
  assert.equal(chartWork({ ...planner, work: { ...planner.work!, attemptId: undefined } }, [plan]).work, undefined);
  assert.equal(JSON.stringify({ planner, plan }), before);
});

test('an archived agent with active work stays inspectable but is never suggested as a new match', () => {
  const person: HubMember = { ...planner, revision: 3, archived: true, status: 'working', work: { ...planner.work!, kind: 'active' } };
  assert.deepEqual(suggestRoles([person]), {});
  assert.equal(matchedMember([person], planner), undefined);
  assert.equal(matchedMember([person], person), person);
  assert.equal(chartWork(person, [plan], 'shoot').work?.attemptId, 'attempt:6');
});

test('a moved brief cannot borrow a different project’s attempt, even with the same saved identity', () => {
  const active = { id: 'attempt:6', assignmentId: plan.id, agentId: planner.id, agentRevision: planner.revision,
    projectId: 'original', state: 'unknown' };
  const person = { ...planner, active, latest: active } as HubAgent;
  assert.equal(chartWork(planner, [plan], 'shoot', person).work, undefined);
  assert.equal(chartWork(planner, [plan], undefined, person).work, planner.work);
  assert.equal(chartStatus(planner, person), 'Outcome unknown');
  assert.equal(chartStatus(planner, { ...person, active: { ...person.active!, state: 'stopping' } }), 'Stopping');
  assert.equal(chartStatus(planner, { ...person, active: { ...person.active!, state: 'running' } }), 'Needs approval');
  assert.equal(chartStatus(planner, { ...person, id: 'other' }), 'Needs review');
});
