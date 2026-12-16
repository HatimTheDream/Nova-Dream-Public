import test from 'node:test';
import assert from 'node:assert/strict';
import { hubLinks, reconcileMeetings, type LinkSource } from '../packages/domain/hub-exchanges';
import { hubConversation, type HubEvidence } from '../apps/client/src/hub-conversation';
import type { HubMember } from '../packages/domain/agent-hub';
import type { HubMeeting } from '../packages/domain/hub-meetings';
import type { Snapshot } from '../packages/domain/contracts';
import type { TeamConversationAccess } from '../packages/domain/team-work';

function scenario() {
  const epoch = crypto.randomUUID(), projectId = 'project:studio';
  const members = ['Planner','Editor'].map((name, i) => ({ name, id: 'a'+i, revision: 4, archived: false })) as HubMember[];
  const snapshot = { epoch, projects: [{ id: projectId, value: { name: 'Studio' } }] } as Snapshot;
  const team = { id: 'team', epoch, projectId, revision: 3, next: 1, state: 'running', updatedAt: 35,
    requests: [{ submit: 'r0' }, { submit: 'r1' }], steps: members.map((m, i) => ({
      agentId: m.id, agentRevision: m.revision, role: i ? 'review' : 'build', conversationId: 'c'+i, operationId: 'op'+i,
      startedAt: i ? 30 : 10, ...(i ? { state: 'running' } :
        { state: 'complete', finishedAt: 20, handoff: { id: 'op0', state: 'completed' } }) })) } as LinkSource;
  const access = (id: string): TeamConversationAccess => {
    const step = team.steps.find(s => s.conversationId === id)!;
    return { teamId: team.id, epoch, agentId: step.agentId, agentRevision: step.agentRevision, role: step.role,
      access: {}, handoffIds: id === 'c1' ? ['wrong','op0','op0'] : [] };
  };
  const note = { id: 'note', revision: 1, text: 'Use the west door.', projectId };
  const evidence = { memory: { revision: 8, entries: [note] },
    conversations: team.steps.map((s,i) => ({ id: s.conversationId, projectId, nativeId: 'n'+i, nativeKey: 'k'+i, connectionGeneration: 'g' })),
    operations: team.steps.map((s,i) => ({ id: s.operationId, requestId: 'r'+i, epoch, conversationId: s.conversationId,
      nativeId: 'n'+i, nativeKey: 'k'+i, connectionGeneration: 'g', state: i ? 'running' : 'completed',
      context: { project: { id: projectId }, memory: { entries: [structuredClone(note)] } },
      text: i ? 'unsettled' : 'I have the studio plan.' })) } as HubEvidence;
  const links = hubLinks(epoch, 8, [team], access);
  return { team, snapshot, members, evidence, links, access, epoch, projectId };
}

test('one exact directional handoff, independent of delivery order, then stop the animation on completion', () => {
  const s = scenario();
  s.links.steps.reverse();
  s.links.steps.push(s.links.steps[0]);
  const view = hubConversation(s);
  assert.equal(view.timeline.length, 2);
  assert.deepEqual(view.flow, { from: 'a0', to: 'a1' });
  assert.equal(view.focus.text, '');
  assert.equal(view.latest.get('a0')?.text, 'I have the studio plan.');
  assert.equal(view.focus.notes[0].text, 'Use the west door.');
  assert.ok(!JSON.stringify(s.links).includes('west door'));
  s.evidence.operations[1].state = 'completed';
  assert.equal(hubConversation(s).flow, undefined);
  assert.equal(hubConversation(s).latest.size, 2);
});

test('a stage sequence alone, a failed handoff or a mismatched session never lights a path', () => {
  const s = scenario();
  for (const patch of [{ handoffIds: [] }, { teamId: 'other' }, { epoch: 'other' }, { agentRevision: 7 }]) {
    const links = hubLinks(s.epoch, 8, [s.team], id => ({ ...s.access(id), ...patch }));
    assert.equal(hubConversation({ ...s, links }).flow, undefined);
  }
  s.team.steps[0].handoff!.state = 'failed';
  assert.equal(hubConversation({ ...s, links: hubLinks(s.epoch,8,[s.team],s.access) }).flow, undefined);
  s.evidence.operations[1].requestId = 'replaced';
  assert.equal(hubConversation(s).flow, undefined);
  s.evidence.conversations[0].archived = true;
  assert.deepEqual(hubConversation(s).timeline, []);
});

test('hide changed or removed memory, unrelated projects, revised profiles and deleted work', () => {
  const s = scenario();
  s.links.memoryRevision++;
  assert.deepEqual(hubConversation(s).focus.notes, []);
  s.links.memoryRevision--;
  s.evidence.memory!.entries[0].text = 'Changed';
  assert.deepEqual(hubConversation(s).focus.notes, []);
  s.evidence.memory!.entries = [];
  assert.deepEqual(hubConversation(s).focus.notes, []);
  assert.deepEqual(hubConversation({ ...s, project: 'unrelated' }).timeline, []);
  s.members[0].revision++;
  assert.equal(hubConversation(s).flow, undefined);
  s.snapshot.projectOrganization = [{ projectId: s.projectId, deleted: true }] as Snapshot['projectOrganization'];
  assert.deepEqual(hubConversation(s).timeline, []);
});

test('only a newer successful turn replaces a bubble and meetings do not imply direct messages', () => {
  const { snapshot, members } = scenario();
  const meeting = { id: 'g', revision: 4, title: 'Gathering', state: 'running', next: 2, updatedAt: 8,
    attendees: members, turns: members.map((m,i) => ({ agentId: m.id, attemptId: 'turn'+i, kind: 'contribution',
      state: 'returned', result: { fileId: 'file'+i, text: 'First '+i } })) } as unknown as HubMeeting;
  meeting.turns.push({ ...meeting.turns[0], attemptId: 'summary', state: 'running', result: undefined });
  const meetings = reconcileMeetings({ current: meeting, history: [] }, { current: { ...meeting, revision: 2, turns: [] }, history: [meeting] });
  const before = hubConversation({ snapshot, members, meetings });
  assert.equal(before.flow, undefined);
  assert.equal(before.previous?.speaker.id, 'a1');
  assert.equal(before.latest.get('a0')?.text, 'First 0');
  assert.equal(before.timeline.length, 3);
  Object.assign(meeting.turns[2], { state: 'returned', result: { fileId: '3', text: 'Final' } });
  assert.equal(hubConversation({ snapshot, members, meetings }).latest.get('a0')?.text, 'Final');
  assert.equal(hubConversation({ snapshot, members, meetings, project: 'other' }).timeline.length, 0);
  assert.equal(reconcileMeetings(meetings, { current: null, history: [] }).current, null);
});

test('a second opinion links the actual previous response to an active skill only while both participants match',()=>{
  const {snapshot,members}=scenario();
  members.push({...members[0],id:'a2',name:'Coach'});
  const meeting={id:'check',revision:3,title:'Review',state:'running',next:2,updatedAt:5,
    attendees:members.map(m=>({...m})),review:{focus:'sequence',check:'timing'},
    turns:members.map((m,i)=>({agentId:m.id,attemptId:'reply'+i,kind:'contribution',
      ...(i===2?{state:'running'}:{state:'returned',result:{fileId:'file'+i,text:'Reply '+i}})}))} as unknown as HubMeeting;
  const view=()=>hubConversation({snapshot,members,meetings:{current:meeting,history:[]}});
  assert.deepEqual(view().flow,{from:'a1',to:'a2'});
  assert.equal(view().focus?.skill,'Time Check');
  assert.equal(view().previous?.skill,'Step Order');
  members[1].revision++;
  assert.equal(view().flow,undefined);
  meeting.state='paused';assert(!view().timeline.some(line=>line.live));
});
