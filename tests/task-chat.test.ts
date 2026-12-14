import assert from 'node:assert/strict';
import test from 'node:test';
import type { AssistantOperation } from '../packages/domain/assistant';
import { defaultLayout, emptyDraft, type Draft, type Entity, type Project, type Snapshot, type Task } from '../packages/domain/contracts';
import {
  captureTask, changeTaskPrompt, matchesTaskReceipt, ownsTaskPrompt, resolveTask, submittedTask, taskDraftIssue,
  taskQuestion, taskReplyKey, type TaskInsertion, type TaskReceipt,
} from '../apps/client/src/task-chat';

const updatedAt = '2026-12-14T09:00:00Z';
const file = { id: 'file:1', name: 'private-project.txt', size: 7, sha256: 'a'.repeat(64) };
const project: Entity<Project> = {
  id: 'project:1', revision: 4, deviceId: 'other', updatedAt,
  value: { name: 'Private project', purpose: 'Internal goals', instructions: 'Internal instructions', attachments: [file] },
};
const task: Entity<Task> = {
  id: 'task:1', revision: 7, deviceId: 'other', updatedAt,
  value: {
    title: 'Choose a venue', notes: 'Invite the neighbors', status: 'open', planned: '', due: '',
    projectId: project.id, waitReason: 'Private reason', dependencies: ['task:2'],
    workLink: { assignmentId: 'assignment:1', assignmentRevision: 8, taskRevision: 6 },
  },
};
const snapshot: Snapshot = {
  epoch: 'workspace', deviceId: 'here', cursor: 0, tasks: [task], projects: [project], drafts: [],
  layout: { id: 'layout', revision: 1, deviceId: 'here', updatedAt, value: defaultLayout },
  capabilities: { assistant: true, voice: false, reason: '' },
};
const source = captureTask(snapshot, task)!;
const before = 'Keep this introduction.';
const prompt = taskQuestion(task.value, 'start', false);
const insertion: TaskInsertion = { id: 'insertion-1', before, prompt, after: before + '\n\n' + prompt };
const draft: Draft = { ...emptyDraft, title: 'My own draft', text: before, attachments: [file] };

test('only the exact prompt that started a send can close on retry, even when the same task is reopened', () => {
  const restored = JSON.parse(JSON.stringify({ taskSource: source, taskInsertionId: insertion.id }));
  assert.equal(ownsTaskPrompt(source, insertion, restored), true);
  assert.equal(ownsTaskPrompt(source, undefined, restored), false);
  assert.equal(ownsTaskPrompt(source, insertion, {}), false);
  assert.equal(ownsTaskPrompt(source, { ...insertion, id: 'new' }, restored), false);
  for (const change of [{ id: 'new' }, { revision: 8 }, { deviceId: 'other' }, { epoch: 'other' },
    { projectId: 'other' }, { projectRevision: 5 }]) {
    assert.equal(ownsTaskPrompt({ ...source, ...change }, insertion, restored), false);
  }
});

test('captures only scoped task and project identity, even when another device saved the task', () => {
  assert.deepEqual(source, {
    epoch: 'workspace', deviceId: 'here', id: task.id, revision: 7, projectId: project.id, projectRevision: 4,
  });
  assert.equal(resolveTask(snapshot, source), task);
  const unfiled = { ...task, value: { ...task.value, projectId: undefined } };
  assert.deepEqual(captureTask(snapshot, unfiled), { ...source, projectId: null, projectRevision: 0 });
  assert.equal(captureTask(snapshot, { ...task, revision: 0 }), undefined);
  assert.equal(captureTask(snapshot, { ...task, value: { ...task.value, title: '   ' } }), undefined);
  assert.equal(captureTask(snapshot, { ...task, value: { ...task.value, trashed: true } }), undefined);
});

test('rejects a changed owner, missing task, newer revision or different project', () => {
  for (const wrong of [
    { epoch: 'other' }, { deviceId: 'other' }, { id: 'task:2' }, { revision: 6 },
    { projectId: null }, { projectRevision: 3 },
  ]) {
    assert.equal(resolveTask(snapshot, { ...source, ...wrong }), undefined);
  }
  assert.equal(resolveTask({ ...snapshot, tasks: [] }, source), undefined);
  assert.equal(resolveTask({ ...snapshot, tasks: [{ ...task, revision: 8 }] }, source), undefined);
  assert.equal(resolveTask({ ...snapshot, projects: [{ ...project, revision: 5 }] }, source), undefined);
});

test('a missing, deleted or Work project cannot start or resume the Chat handoff', () => {
  const work: Entity<Project> = { ...project, value: { ...project.value, space: 'work' } };
  for (const changed of [
    { ...snapshot, projects: [] },
    { ...snapshot, projects: [work] },
    { ...snapshot, projectOrganization: [{ projectId: project.id, revision: 2, deleted: true }] },
  ]) {
    assert.equal(captureTask(changed, task), undefined);
    assert.equal(resolveTask(changed, source), undefined);
  }
});

test('prompts include the title and only explicitly selected nonblank notes', () => {
  for (const [kind, instruction] of [
    ['start', 'Help me choose one small first step for this task.'],
    ['plan', 'Break this task into a short, practical plan with time estimates.'],
  ] as const) {
    const expected = instruction + ' Leave my saved work unchanged.\n\nTask: Choose a venue';
    assert.equal(taskQuestion(task.value, kind, false), expected);
    assert.equal(taskQuestion(task.value, kind, true), expected + '\nNotes: Invite the neighbors');
    assert.equal(taskQuestion({ ...task.value, notes: '  ' }, kind, true), expected);
  }
});

test('append and undo change only text, retain the existing project choice and refuse stale edits', () => {
  for (const current of [draft, { ...draft, projectId: project.id }]) {
    const added = changeTaskPrompt(current, current, source, insertion.after);
    assert.deepEqual(added, { ...current, text: insertion.after });
    assert.deepEqual(changeTaskPrompt(added, added, source, insertion.before), current);
    assert.equal(current.text, before);
    assert.throws(() => changeTaskPrompt({ ...added, text: 'New writing' }, added, source, before));
    assert.throws(() => changeTaskPrompt({ ...current }, current, source, insertion.after));
  }
  assert.equal(changeTaskPrompt(draft, draft, source, 'x'.repeat(100000)).text.length, 100000);
  assert.throws(() => changeTaskPrompt(draft, draft, source, 'x'.repeat(100001)), /limit/);
});

test('refuses incompatible or already bound drafts at both insertion and submission', () => {
  const incompatible: Partial<Draft>[] = [
    { space: 'work' }, { projectId: 'project:2' }, { conversationId: 'existing' },
    { workMode: 'goal' }, { workMode: 'research' }, { workMode: 'image' }, { workMode: 'plan' },
    { idea: { pursuitId: 'pursuit', entryId: 'entry' } },
    { refineSource: { outputId: 'output', version: 2, sha256: 'b'.repeat(64) } },
  ];
  for (const patch of incompatible) {
    const bound = { ...draft, ...patch, text: insertion.after };
    assert.ok(taskDraftIssue(bound, source));
    assert.throws(() => changeTaskPrompt(bound, bound, source, before));
    assert.equal(submittedTask(snapshot, bound, source, insertion), undefined);
  }
});

test('linking requires the live source, explicit insertion and its surviving prompt', () => {
  const edited = { ...draft, text: insertion.after + '\nKeep it short.' };
  assert.deepEqual(submittedTask(snapshot, edited, source, insertion), source);
  assert.equal(submittedTask(snapshot, edited, source), undefined);
  assert.equal(submittedTask(snapshot, edited, undefined, insertion), undefined);
  assert.equal(submittedTask(snapshot, draft, source, insertion), undefined);
  assert.equal(submittedTask({ ...snapshot, epoch: 'other' }, edited, source, insertion), undefined);
  assert.equal(submittedTask({ ...snapshot, tasks: [{ ...task, revision: 9 }] }, edited, source, insertion), undefined);
});

test('a retained receipt needs the exact request, workspace, device, chat and submitted draft revision', () => {
  const chat = 'conversation';
  const receipt: TaskReceipt = { source, requestId: 'request', draftRevision: 3 };
  const operation: AssistantOperation = {
    id: 'op', requestId: receipt.requestId, deviceId: 'here', epoch: 'workspace',
    conversationId: chat, conversationRevision: 1, connectionGeneration: 'generation',
    nativeKey: 'key', nativeId: 'native', nativeRunId: null, state: 'accepted', input: insertion.after,
    context: { project: null, attachments: [], draftId: 'draft:here:conversation', draftRevision: 3, digest: 'digest' },
    model: null, thinking: null, createdAt: updatedAt, updatedAt, text: '', lastSequence: 0,
  };
  const restored: TaskReceipt = JSON.parse(JSON.stringify(receipt));
  assert.equal(matchesTaskReceipt(restored, chat, operation), true);
  assert.equal(matchesTaskReceipt(restored, 'other', operation), false);
  for (const patch of [
    { requestId: 'other' }, { deviceId: 'other' }, { epoch: 'other' }, { conversationId: 'other' },
    { context: { ...operation.context, draftId: 'draft:here:other' } },
    { context: { ...operation.context, draftRevision: 4 } },
  ]) {
    assert.equal(matchesTaskReceipt(restored, chat, { ...operation, ...patch }), false);
  }
});

test('local task links cannot collide across scopes or ambiguous separators', () => {
  const keys = [
    taskReplyKey('a:b', 'c', 'd'), taskReplyKey('a', 'b:c', 'd'), taskReplyKey('a', 'b', 'c:d'),
    taskReplyKey('a', 'b', 'd'), taskReplyKey('a', 'c', 'd'),
  ];
  assert.equal(new Set(keys).size, keys.length);
});
