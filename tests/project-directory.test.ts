import assert from 'node:assert/strict';
import test from 'node:test';
import type { Snapshot } from '../packages/domain/contracts';
import { projectCounts, projectDirectory } from '../apps/client/src/project-directory';

const source = {
  projects: [
    { id: 'a', value: { name: 'Friday’s trip', purpose: 'Find cafés in Montréal', instructions: 'Confidential' } },
    { id: 'b', value: { name: 'Travel', space: 'work', purpose: 'Collect photos', workspace: { folder: 'Confidential' } } },
    { id: 'c', value: { name: 'Past trip', purpose: 'Montréal' } },
  ],
  projectOrganization: [{ projectId: 'c', revision: 1, deleted: true }]
} as Snapshot;

test('project search combines purpose and name inside the chosen filter, preserving spelling and order', () => {
  const before = structuredClone(source);
  assert.deepEqual(projectDirectory(source, 'chat', "  montreal   friday's "), { size:1, results:[source.projects[0]] });
  assert.deepEqual(projectDirectory(source, 'work', 'cafés'), { size:1, results:[] });
  assert.deepEqual(projectDirectory(source, 'all', ' '), { size:2, results:source.projects.slice(0,2) });
  assert.deepEqual(projectDirectory(source, 'all', 'confidential').results, []);
  assert.deepEqual(source, before);
});

test('the same term cannot surface deleted projects in active results or vice versa', () => {
  assert.deepEqual(projectDirectory(source, 'deleted', 'trip').results, [source.projects[2]]);
  assert.deepEqual(projectDirectory(source, 'all', 'trip').results, [source.projects[0]]);
});

test('open work and conversations are counted independently, with no unfiled, skipped, completed or discarded tasks', () => {
  const snapshot = {
    layout: {value: {timezone:'UTC'}},
    tasks: [
      {value:{status:'open',projectId:'a'}}, {value:{status:'done',projectId:'a'}},
      {value:{status:'skipped',projectId:'b'}}, {value:{status:'open',projectId:'b',trashed:true}},
      {value:{status:'open',projectId:null}}
    ]
  } as Snapshot;
  const counts = projectCounts(snapshot,[{projectId:'a'},{projectId:'b'},{projectId:'b'},{projectId:null}],Date.UTC(2026,1,1));
  assert.deepEqual([...counts],[['a',{conversations:1,tasks:1}],['b',{conversations:2,tasks:0}]]);
});
