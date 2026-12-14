import { canFollowReply, spokenReply } from '../apps/client/src/spoken-reply.js';
import type { AssistantOperation, ConversationHistory } from '../packages/domain/assistant.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { localDictation } from '../apps/client/src/local-dictation';
import { DeviceReader, type SpeechPlatform } from '../apps/client/src/read-aloud';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const local = { name: 'Installed', lang: 'en-GB', localService: true } as SpeechSynthesisVoice;
const remote = { name: 'Cloud', lang: 'en-US', default: true, localService: false } as SpeechSynthesisVoice;

function readerFixture(t: TestContext, voices: SpeechSynthesisVoice[]) {
  const utterances: SpeechSynthesisUtterance[] = [];
  let networkCalls = 0;
  let cancellations = 0;
  const forbidden = async () => {
    networkCalls++;
    throw Error('Provider must remain unused');
  };
  const platform: SpeechPlatform = {
    speech: {
      getVoices: () => voices,
      speak: (value) => utterances.push(value),
      cancel: () => {
        cancellations++;
      },
      pause() {},
      resume() {},
    },
    utterance: (text) => ({ text }) as SpeechSynthesisUtterance,
  };
  const settings = {
    language: () => 'en-US',
    device: () => platform,
    provider: { catalog: forbidden, speak: forbidden },
  };
  const reader = new DeviceReader(settings);
  t.after(() => {
    reader.stop();
    assert.equal(networkCalls, 0);
  });
  return { reader, platform, utterances, cancellations: () => cancellations };
}

test('only an installed matching voice can read a cleaned, chunked answer', async (t) => {
  const voices = [remote, local];
  const { reader, utterances } = readerFixture(t, voices);
  reader.start('one', '# **Next**\n\n' + 'Read this sentence. '.repeat(45));
  await tick();
  const first = utterances[0];
  assert.equal(first.voice, local);
  assert.equal(first.lang, local.lang);
  assert.match(first.text, /^Next/);
  assert(first.text.length <= 240);
  assert.equal(reader.getSnapshot().phase, 'preparing');
  first.onstart?.call(first, {} as SpeechSynthesisEvent);
  assert.equal(reader.getSnapshot().phase, 'speaking');
  voices.pop();
  first.onend?.call(first, {} as SpeechSynthesisEvent);
  assert.equal(reader.getSnapshot().phase, 'error');
  assert.equal(utterances.length, 1);
});

test('remote, missing, unverifiable or unrelated voices never fall back to the system default', async (t) => {
  for (const voices of [
    [],
    [remote],
    [{ ...local, lang: 'fr-FR' }],
    [{ lang: 'en-US' } as SpeechSynthesisVoice],
  ]) {
    const { reader, utterances } = readerFixture(t, voices);
    reader.start('one', 'Private answer');
    await tick();
    assert.equal(reader.getSnapshot().phase, 'error');
    reader.useDeviceVoice();
    await tick();
    assert.equal(utterances.length, 0);
  }
});

test('a replaced reply, stopped lookup and late speech events cannot restart local playback', async (t) => {
  const { reader, platform, utterances, cancellations } = readerFixture(t, [local]);
  let ready!: () => void;
  platform.ready = () =>
    new Promise((resolve) => {
      ready = resolve;
    });
  reader.start('first', 'Wait');
  reader.stop();
  ready();
  await tick();
  assert.equal(utterances.length, 0);
  platform.ready = undefined;
  reader.start('second', 'Second. '.repeat(50));
  await tick();
  reader.start('third', 'Third.');
  await tick();
  const [old, latest] = utterances;
  old.onend?.call(old, {} as SpeechSynthesisEvent);
  assert.equal(reader.getSnapshot().messageId, 'third');
  reader.stop();
  latest.onstart?.call(latest, {} as SpeechSynthesisEvent);
  latest.onend?.call(latest, {} as SpeechSynthesisEvent);
  assert.equal(cancellations(), 2);
  assert.equal(utterances.length, 2);
  assert.equal(reader.getSnapshot().phase, 'idle');
});

test('a spoken follow-up needs natural playback of every chunk and only fires once', async (t) => {
  const { reader, utterances } = readerFixture(t, [local]);
  let ended = 0;
  reader.start('one', 'This is one sentence. '.repeat(30), () => ended++);
  await tick();
  const event = {} as SpeechSynthesisEvent;
  for (let i = 0; i < utterances.length; i++) {
    const current = utterances[i];
    assert.equal(ended, 0);
    current.onstart?.call(current, event);
    current.onend?.call(current, event);
    current.onend?.call(current, event);
  }
  assert.ok(utterances.length > 1);
  assert.equal(ended, 1);
  assert.equal(reader.getSnapshot().phase, 'idle');
});

test('failed, skipped, stopped or replaced playback cannot activate a microphone follow-up', async (t) => {
  const { reader, utterances } = readerFixture(t, [local]);
  const event = {} as SpeechSynthesisEvent;
  let ended = 0;
  for (const exit of ['error', 'skip', 'stop', 'replace', 'empty']) {
    reader.start(exit, exit === 'empty' ? '' : 'A short answer', () => ended++);
    await tick();
    if (exit === 'empty') continue;
    const current = utterances.at(-1)!;
    if (exit !== 'skip') current.onstart?.call(current, event);
    if (exit === 'error')
      current.onerror?.call(current, { error: 'interrupted' } as SpeechSynthesisErrorEvent);
    if (exit === 'stop') reader.stop();
    if (exit === 'replace') reader.start('another', 'A different message.');
    current.onend?.call(current, event);
    await tick();
  }
  assert.equal(ended, 0);
});

// No browser APIs, permission prompts, audio capture or downloads run in these tests.
function recognition(t: TestContext, availability: string | Promise<string> = 'available') {
  const checks: unknown[] = [];
  let installs = 0;
  let mic!: FakeRecognition;
  class FakeRecognition {
    processLocally = false;
    interimResults = false;
    lang = '';
    starts = 0;
    stops = 0;
    aborts = 0;
    onaudiostart!: () => void;
    onspeechstart!: () => void;
    onspeechend!: () => void;
    onend!: () => void;
    onresult!: (event: unknown) => void;
    onerror!: (event: { error: string }) => void;
    constructor() {
      mic = this;
    }
    static async available(settings: unknown) {
      checks.push(settings);
      return availability;
    }
    static async install() {
      installs++;
    }
    start() {
      this.starts++;
      assert.equal(this.processLocally, true);
    }
    stop() {
      this.stops++;
    }
    abort() {
      this.aborts++;
    }
    result(...parts: string[]) {
      this.onresult({ results: parts.map((transcript) => ({ isFinal: true, 0: { transcript } })) });
    }
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'SpeechRecognition');
  Object.defineProperty(globalThis, 'SpeechRecognition', { configurable: true, value: FakeRecognition });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'SpeechRecognition', prior);
    else Reflect.deleteProperty(globalThis, 'SpeechRecognition');
    assert.equal(installs, 0);
  });
  return { checks, mic: () => mic };
}

test('an uninstalled language is unavailable without download or a microphone request', async (t) => {
  const f = recognition(t, 'downloadable');
  assert.equal(await localDictation('en-US'), undefined);
  assert.deepEqual(f.checks, [{ langs: ['en-US'], processLocally: true }]);
  assert.equal(f.mic().starts, 0);
});

test('leaving during a language check retires that probe before the browser answers', async t => {
  let resolve!: (value: string) => void;
  const f = recognition(t, new Promise<string>(done => { resolve = done; }));
  const controller = new AbortController();
  const request = localDictation('en-US', controller.signal);
  controller.abort();
  assert.equal(await request, undefined);
  resolve('available');
  await tick();
  assert.equal(f.mic().starts, 0);
  assert.equal(await localDictation('en-US', controller.signal), undefined);
  assert.equal(f.checks.length, 1);
  assert.ok(await localDictation('en-US'));
  assert.equal(f.checks.length, 2);
  assert.equal(f.mic().starts, 0);
});

test('late local availability is retired before it can start dictation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready!: (value: string) => void;
  const f = recognition(
    t,
    new Promise<string>((resolve) => {
      ready = resolve;
    })
  );
  const turn = localDictation('en-US');
  t.mock.timers.tick(5000);
  assert.equal(await turn, undefined);
  ready('available');
  await tick();
  assert.equal(f.mic().starts, 0);
});

test('live captions can change without inserting guesses or replaying after stop', async (t) => {
  const f = recognition(t);
  const turn = await localDictation('en-US');
  const mic = f.mic();
  const captions: string[] = [],
    kept: string[] = [];
  let audio = 0;
  turn!.start(
    (s) => kept.push(s),
    () => {},
    {
      onAudio: () => audio++,
      onWords: (s) => captions.push(s),
    }
  );
  assert.equal(mic.interimResults, true);
  assert.equal(audio, 0);
  mic.onaudiostart();
  mic.onresult({ results: [{ isFinal: false, 0: { transcript: 'Book a car' } }] });
  assert.equal(audio, 1);
  assert.deepEqual(kept, []);
  mic.result('Book a call');
  mic.onend();
  mic.result('Late text');
  assert.deepEqual(captions, ['Book a car', 'Book a call']);
  assert.deepEqual(kept, ['Book a call']);
});

test('local speech starts once, ignores interim guesses and drains one final transcript on silence', async (t) => {
  const f = recognition(t);
  const turn = await localDictation('en-US');
  const mic = f.mic(),
    texts: string[] = [],
    ends: (string | undefined)[] = [];
  assert(turn);
  assert.equal(mic.starts, 0);
  turn.start(
    (text) => texts.push(text),
    (error) => ends.push(error)
  );
  turn.start(
    () => assert.fail(),
    () => assert.fail()
  );
  mic.onresult({ results: [{ isFinal: false, 0: { transcript: 'guess' } }] });
  mic.result('First');
  mic.onspeechend();
  turn.stop();
  mic.result('First', 'second.');
  mic.result('First', 'second.');
  mic.onend();
  mic.onerror({ error: 'aborted' });
  assert.deepEqual(texts, ['First', 'First second.']);
  assert.deepEqual(ends, [undefined]);
  assert.equal(mic.starts, 1);
  assert.equal(mic.stops, 1);
});

test('denial is reported once and cancellation retires pending recognition and late permission', async (t) => {
  const f = recognition(t);
  const ends: (string | undefined)[] = [];
  const denied = await localDictation('en-US');
  denied!.start(
    () => assert.fail(),
    (error) => ends.push(error)
  );
  f.mic().onerror({ error: 'not-allowed' });
  f.mic().onend();
  assert.match(ends[0]!, /denied/);
  const cancelled = await localDictation('en-US');
  cancelled!.start(
    () => assert.fail(),
    (error) => ends.push(error)
  );
  cancelled!.abort();
  f.mic().onaudiostart();
  f.mic().result('Retired text');
  f.mic().onend();
  assert.equal(f.mic().aborts, 2);
  assert.equal(ends.length, 1);
});

test('initial silence and continuous speech have bounded stop and cleanup deadlines', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = recognition(t);
  for (const limit of [7000, 45000]) {
    let ends = 0;
    const turn = await localDictation('en-US');
    turn!.start(
      () => assert.fail(),
      () => {
        ends++;
      }
    );
    const mic = f.mic();
    mic.onaudiostart();
    if (limit === 45000) mic.onspeechstart();
    t.mock.timers.tick(limit - 1);
    assert.equal(mic.stops, 0);
    t.mock.timers.tick(1);
    assert.equal(mic.stops, 1);
    t.mock.timers.tick(2500);
    assert.equal(mic.aborts, 1);
    assert.equal(ends, 1);
  }
});
test('aloud replies are scoped to one completed turn and the current conversation tail', () => {
  const turn = { conversationId: 'here', operationId: 'mine', expires: Date.now() + 3000 };
  const operation = {
    id: 'mine',
    conversationId: 'here',
    nativeRunId: 'run',
    state: 'completed',
  } as AssistantOperation;
  const match = { id: 'a', role: 'assistant', text: 'Yes', operationId: 'mine' };
  const history = {
    conversationId: 'here',
    messages: [match, { ...match, id: 'b', operationId: 'other', runId: 'run' }],
  } as ConversationHistory;
  assert.equal(spokenReply(turn, [operation], history)?.id, 'a');
  assert.equal(spokenReply(turn, [operation], { ...history, hasNewer: true }), undefined);
  assert.equal(spokenReply(turn, [operation], { ...history, conversationId: 'other' }), undefined);
  assert.equal(spokenReply(turn, [{ ...operation, state: 'running' }], history), undefined);
  assert.equal(
    spokenReply(turn, [operation], { ...history, messages: history.messages.slice(1) }),
    undefined
  );
});

test('only an opted-in, unexpired, unchanged latest reply is eligible for another voice turn', () => {
  const turn = { conversationId: 'here', operationId: 'mine', expires: Date.now() + 3000, listenAfter: true };
  const finished = { turn, id: 'nova', textHash: 'original' };
  const op = { id: 'mine', conversationId: 'here', state: 'completed' } as AssistantOperation;
  const reply = {
    novaId: 'nova',
    id: 'a',
    role: 'assistant',
    text: 'Yes',
    textHash: 'original',
    operationId: 'mine',
  };
  const history = { conversationId: 'here', messages: [reply] } as ConversationHistory;
  assert.ok(canFollowReply(finished, [op], history));
  for (const variant of [{ listenAfter: false }, { expires: 0 }, { conversationId: 'different' }]) {
    assert.equal(canFollowReply({ ...finished, turn: { ...turn, ...variant } }, [op], history), false);
  }
  assert.equal(canFollowReply({ ...finished, textHash: 'edited' }, [op], history), false);
  assert.equal(canFollowReply({ ...finished, id: 'replaced' }, [op], history), false);
  assert.equal(canFollowReply(finished, [{ ...op, cancelRequested: true }], history), false);
  assert.equal(canFollowReply(finished, [op], { ...history, hasNewer: true }), false);
  assert.equal(canFollowReply(finished, [op], { ...history, activeRunIds: ['pending'] }), false);
  assert.equal(
    canFollowReply(finished, [op], { ...history, inFlightRun: { runId: 'new', text: '' } }),
    false
  );
  const message = history.messages[0];
  const current = { ...op, nativeId: 'session', nativeKey: 'key', connectionGeneration: 'now' };
  const source = {
    nativeId: 'session',
    nativeKey: 'key',
    connectionGeneration: 'old',
    kind: 'operation' as const,
    observedAt: new Date().toISOString(),
    bindingId: 'current',
  };
  assert.equal(
    canFollowReply(finished, [current], {
      ...history,
      nativeId: 'session',
      messages: [{ ...message, source }],
    }),
    false
  );
  assert.equal(
    canFollowReply(finished, [op], { ...history, messages: [{ ...message, delivery: 'running' }] }),
    false
  );
  for (const role of ['user', 'assistant'] as const) {
    const newer = { ...message, id: 'other', novaId: 'other', operationId: 'other', role };
    assert.equal(canFollowReply(finished, [op], { ...history, messages: [message, newer] }), false);
  }
});
