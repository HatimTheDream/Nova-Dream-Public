import type { AssistantState, AssistantOperation } from '../../../packages/domain/assistant';
import type { HubMember } from '../../../packages/domain/agent-hub';
import type { HubLinks } from '../../../packages/domain/hub-exchanges';
import { reviewSkills } from '../../../packages/domain/review-skills';
import type { HubMeetingState } from '../../../packages/domain/hub-meetings';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { MemoryEntry } from '../../../packages/domain/memory';

export type HubEvidence = Pick<AssistantState, 'operations' | 'conversations' | 'memory'>;
export type Line = {
  id: string; group: string; title: string; speaker: HubMember; text: string; at: number; order: number;
  live: boolean; from?: string; conversation?: string; meeting?: string; label: string;
  tool?: string; skill?: string; notes: MemoryEntry[];
};
type Source = {
  snapshot: Pick<Snapshot, 'epoch' | 'projects' | 'projectOrganization'>;
  members: HubMember[]; meetings?: HubMeetingState; links?: HubLinks; evidence?: HubEvidence; project?: string;
};

function currentNotes(operation: AssistantOperation, project: string, revision: number, memory?: HubEvidence['memory']) {
  if (!memory || revision !== memory.revision) return [];
  const entries = operation.context.memory?.entries ?? [];
  return memory.entries.filter(note => (note.projectId === null || note.projectId === project) &&
    entries.some(captured => captured.id === note.id && captured.revision === note.revision &&
      captured.projectId === note.projectId && captured.text === note.text));
}

export function hubConversation({ snapshot, members, meetings, links, evidence, project }: Source) {
  const people = new Map(members.filter(m => !m.archived).map(m => [m.id, m]));
  const events = new Map<string, Line>();
  if (links?.epoch === snapshot.epoch && evidence) {
    const projects = new Map(snapshot.projects.filter(p => !snapshot.projectOrganization?.some(o =>
      o.projectId === p.id && o.deleted)).map(p => [p.id, p]));
    const conversations = new Map(evidence.conversations.map(c => [c.id, c]));
    const operations = new Map(evidence.operations.map(o => [o.id, o]));
    const byStep = new Map<string, Line>();
    for (const step of [...links.steps].sort((a,b) => a.order - b.order)) {
      const speaker = people.get(step.agentId), op = operations.get(step.operationId);
      const chat = conversations.get(step.conversationId), scope = projects.get(step.projectId);
      if (!speaker || speaker.revision !== step.agentRevision || !op || !scope || (project && project !== scope.id) ||
          !chat || chat.archived || chat.deleted || chat.pendingSettings?.deleted || chat.pendingSettings?.archived ||
          chat.projectId !== scope.id || op.context.project?.id !== scope.id || op.epoch !== snapshot.epoch ||
          op.requestId !== step.requestId || op.conversationId !== chat.id || op.nativeId !== chat.nativeId ||
          op.nativeKey !== chat.nativeKey || op.connectionGeneration !== chat.connectionGeneration) continue;
      const live = step.live && (op.state === 'accepted' || op.state === 'running');
      if (!live && op.state !== 'completed') continue;
      const group = 'team:' + step.teamId;
      const source = step.from.map(id => byStep.get(id)).filter((item): item is Line =>
        !!item && item.group === group && !item.live && item.speaker.id !== speaker.id && item.order < step.order).at(-1);
      const tool = live ? op.tools?.findLast(t => t.state === 'running') : undefined;
      const line: Line = { group, id: 'work:' + op.id, speaker, title: scope.value.name, at: step.time,
        label: step.role, text: live ? '' : op.text.trim(), order: step.order, from: source?.id, live,
        conversation: chat.id, tool: tool?.title || tool?.name,
        notes: currentNotes(op, scope.id, links.memoryRevision, evidence.memory) };
      byStep.set(op.id, line);
      events.set(line.id, line);
    }
  }
  if (!project && meetings) for (const meeting of [...(meetings.current ? [meetings.current] : []), ...meetings.history]) {
    for (const [order, turn] of meeting.turns.entries()) {
      const speaker = people.get(turn.agentId);
      if (!speaker || !meeting.attendees.some(a => a.id === speaker.id && a.revision === speaker.revision) || !turn.attemptId) continue;
      const live = meeting.state === 'running' && meeting.next === order && turn.state === 'running';
      if (!live && !(turn.state === 'returned' && turn.result?.fileId && turn.result.text.trim())) continue;
      const id = 'meeting:' + meeting.id + ':' + turn.attemptId;
      const skill = meeting.review && (order === 1 || order === 2)
        ? reviewSkills[order === 1 ? meeting.review.focus : meeting.review.check].name : undefined;
      // Only bounded reviews deliver the preceding reply as an explicit handoff.
      const source = meeting.review && order > 0 ? meeting.turns[order - 1] : undefined;
      const prior = source?.state === 'returned' && source.attemptId ?
        events.get('meeting:' + meeting.id + ':' + source.attemptId) : undefined;
      if (!events.has(id)) events.set(id, { id, group: 'meeting:' + meeting.id, title: meeting.title,
        at: meeting.updatedAt, order, speaker, meeting: meeting.id, label: turn.kind, live, notes: [],
        ...(skill ? { skill } : {}),
        ...(prior && prior.speaker.id !== speaker.id && prior.order === order-1 ? { from: prior.id } : {}),
        text: live ? '' : turn.result!.text.trim() });
    }
  }
  const timeline = [...events.values()].sort((a,b) => b.at - a.at || b.order - a.order || a.id.localeCompare(b.id));
  const latest = new Map<string, Line>();
  for (const item of timeline) if (item.text && !latest.has(item.speaker.id)) latest.set(item.speaker.id, item);
  const focus = timeline.find(l => l.live) ?? timeline[0];
  const previous = focus?.from ? events.get(focus.from) : focus?.meeting ?
    timeline.find(l => l.group === focus.group && l.order < focus.order && l.speaker.id !== focus.speaker.id) : undefined;
  const flow = focus?.live && focus.from && previous ? { from: previous.speaker.id, to: focus.speaker.id } : undefined;
  return { timeline, latest, focus, previous, flow };
}
export type ConversationView = ReturnType<typeof hubConversation>;
