import test from 'node:test';
import assert from 'node:assert/strict';
import { findSettings } from '../apps/client/src/settings-find';

const sections = [
  { id:'general', label:'Appearance' }, { id:'assistant', label:'Assistant Setup' },
  { id:'data', label:'Backups & Recovery' }, { id:'updates', label:'Updates' },
  { id:'phone', label:'Devices' }, { id:'accounts', label:'Accounts' }
] as const;
const index = sections.map(s => ({...s, description:''}));
const lookup = (input: string, phone = false, recovery = false) =>
  findSettings(index, input, { phone, recovery }).map(r => r.target ?? r.section.id);

test('plain words match control labels, and ambiguous text keeps both choices', () => {
  for (const [q, target] of Object.entries({ 'dark mode':'theme', 'RED icon':'icon', 'reduce animations':'motion',
    '  TIME   ZONE ':'timezone', 'task sounds':'sound', 'assistant font':'message', 'larger app text':'interface', 'reset menu':'navigation' })) {
    assert.deepEqual(lookup(q), [target], q);
  }
  assert.deepEqual(lookup('larger text'), ['interface', 'message']);
  assert.deepEqual(lookup('font size'), ['interface', 'message']);
  assert.deepEqual(lookup('unrecognized'), []);
});

test('host topics stay inside the supplied destinations, even across access and recovery changes', () => {
  for (const [q, section] of Object.entries({openclaw:'assistant',voice:'assistant',gmail:'accounts',backup:'data',upgrade:'updates',github:'accounts'})) {
    assert.deepEqual(lookup(q), [section], q);
    assert.deepEqual(lookup(q,true), []);
  }
  for (const name of ['6.3 Astra','GPT-6.3','model list','refresh models','default model','OpenClaw models']) {
    assert.deepEqual(lookup(name), ['models'], name);
    assert.deepEqual(lookup(name, true), []);
    assert.ok(!lookup(name, false, true).includes('models'));
  }
  assert.deepEqual(lookup('github',false,true), []);
  assert.deepEqual(lookup('',true), ['general','phone']);
  assert.deepEqual(lookup('version',true), ['phone']);
  assert.deepEqual(lookup('sound',true), ['sound']);
  assert.deepEqual(findSettings(index.slice(0,1),'backup',{phone:false,recovery:false}), []);
});
