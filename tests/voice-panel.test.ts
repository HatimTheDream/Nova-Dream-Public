import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Parser } from 'htmlparser2';
import type { AppIconChoice } from '../packages/domain/contracts';
import type { VoiceController, VoiceView } from '../apps/client/src/voice-controller';

const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react' && context.parentURL?.includes('/apps/client/src/')) return { url: 'nova-test:voice-panel-react', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url === 'nova-test:voice-panel-react') return { format: 'module', shortCircuit: true, source: `
      export * from ${JSON.stringify(reactUrl)};
      import React from ${JSON.stringify(reactUrl)};
      export const useSyncExternalStore = (subscribe, snapshot) => React.useSyncExternalStore(subscribe, snapshot, snapshot);
    ` };
    return next(url, context);
  },
});
const { VoicePanel } = await import('../apps/client/src/VoicePanel');
hooks.deregister();

type Element = { name: string; attributes: Record<string, string>; text: string; children: Element[] };
function renderPanel(appIcon: AppIconChoice, patch: Partial<VoiceView>, floating = false, levels = { input: 0, output: 0 }) {
  const voice: VoiceView = { phase: 'connected', muted: false, speaking: false, listening: false, processing: false, soundBlocked: false, message: '', turns: [], unsaved: 0, ...patch };
  const controller = { subscribe: () => () => {}, getSnapshot: () => voice, subscribeLevels: () => () => {}, getLevelsSnapshot: () => levels } as unknown as VoiceController;
  const markup = renderToStaticMarkup(createElement(VoicePanel, { appIcon, controller, floating, openConversation() {} }));
  const elements: Element[] = [], stack: Element[] = [];
  new Parser({
    onopentag(name, attributes) {
      const element = { name, attributes, text: '', children: [] };
      stack.at(-1)?.children.push(element); elements.push(element); stack.push(element);
    },
    ontext(text) { for (const element of stack) element.text += text; },
    onclosetag() { stack.pop(); },
  }).end(markup);
  const withClass = (className: string) => elements.find(element => element.attributes.class?.split(' ').includes(className));
  return {
    elements, portrait: withClass('voice-assistant-mark'), art: withClass('square-lynx-art'),
    summary: withClass('voice-summary'), pulse: withClass('voice-connection-pulse'), listeningCue: withClass('voice-listening-cue'),
    status: elements.find(element => element.attributes.role === 'status'),
    button: (label: string) => elements.find(element => element.name === 'button' && element.attributes['aria-label'] === label),
  };
}


test('inline and floating voice use the selected artwork while the ready microphone waits for speech', () => {
  for (const choice of ['red', 'cream'] as const) for (const floating of [false, true]) {
    for (const listening of [false, true]) {
      const panel = renderPanel(choice, { listening }, floating);
      assert.equal(panel.portrait?.attributes['data-expression'], 'listening');
      assert.ok(panel.art);
      assert.equal(panel.elements.some(node => node.name === 'img'), false, 'the logo is separate from the voice character');
      assert.ok(panel.listeningCue, 'a ready microphone has a distinct listening cue even before detected speech');
      assert.equal(panel.status?.text, 'Listening');
      assert.equal(panel.pulse, undefined);
    }
  }
});

test('artwork reacts to the audible side of the call and rests outside listening or playback', () => {
  const levels = { input: .72, output: .31 };
  const listening = renderPanel('red', {}, false, levels);
  assert.equal(listening.summary?.attributes.style, '--voice-level:0.72');
  assert.equal(listening.summary?.attributes['data-expression'], 'listening');
  const speaking = renderPanel('cream', { speaking: true, muted: true }, false, levels);
  assert.equal(speaking.summary?.attributes.style, '--voice-level:0.31');
  assert.equal(speaking.summary?.attributes['data-expression'], 'speaking');
  assert.equal(speaking.listeningCue, undefined);
  for (const patch of [{ muted: true }, { processing: true }, { phase: 'ended' as const }, { phase: 'connecting' as const }]) {
    const resting = renderPanel('red', patch, true, levels);
    assert.equal(resting.summary?.attributes.style, '--voice-level:0');
    assert.equal(resting.listeningCue, undefined);
  }
  assert.equal(renderPanel('red', {}, false).summary?.attributes.style, '--voice-level:0', 'silence does not invent a pulse');
});

test('processing and mute show rest, actual playback takes priority, and readiness restores listening', () => {
  for (const choice of ['red', 'cream'] as const) {
    const voice: Partial<VoiceView> = {};
    const transition = (patch: Partial<VoiceView>, expression: 'idle' | 'listening' | 'speaking', status: string) => {
      Object.assign(voice, patch);
      const panel = renderPanel(choice, voice);
      assert.equal(panel.portrait?.attributes['data-expression'], expression);
      assert.equal(panel.status?.text, status);
    };
    transition({ processing: true }, 'idle', 'Thinking');
    transition({ speaking: true }, 'speaking', 'Speaking');
    transition({ muted: true }, 'speaking', 'Speaking');
    transition({ speaking: false, processing: false, listening: true }, 'idle', 'Muted');
    transition({ muted: false, listening: false }, 'listening', 'Listening');
    transition({ processing: true }, 'idle', 'Thinking');
    transition({ processing: false }, 'listening', 'Listening');
  }
});

test('connection stages replace stale activity artwork with a pulse and retain the End control', () => {
  for (const choice of ['red', 'cream'] as const) for (const floating of [false, true]) {
    for (const phase of ['permission', 'preparing', 'connecting'] as const) {
      const panel = renderPanel(choice, { phase, speaking: true, listening: true, processing: true, muted: true }, floating);
      assert.equal(panel.portrait, undefined);
      assert.ok(panel.pulse);
      assert.equal(panel.pulse.attributes['aria-hidden'], 'true');
      assert.equal(panel.status?.text, 'Connecting');
      assert.ok(panel.button('End voice call'));
      assert.equal(panel.button('End voice call')?.attributes.disabled, undefined);
    }
  }
});

test('stopped calls use resting art and retain caption recovery without showing stale activity', () => {
  for (const phase of ['ending', 'ended', 'error'] as const) {
    const panel = renderPanel('cream', { phase, speaking: true, listening: true, processing: true });
    assert.equal(panel.portrait?.attributes['data-expression'], 'idle');
    assert.equal(panel.pulse, undefined);
    assert.equal(panel.status?.text, 'Audio is off');
    if (phase !== 'ending') {
      assert.ok(panel.button('Close voice call'));
      assert.equal(panel.button('End voice call'), undefined);
      const unsaved = renderPanel('cream', { phase, unsaved: 2 });
      assert.ok(unsaved.button('Retry saving voice captions'));
      assert.equal(unsaved.button('Close voice call'), undefined);
    }
  }
  assert.equal(renderPanel('red', { phase: 'idle' }).elements.length, 0);
});

test('the compact details control is art-only while call status and original conversation remain accessible', () => {
  const attempt = { target: { conversation: { id: 'original-call', title: 'Original call' } } } as VoiceView['attempt'];
  for (const floating of [false, true]) for (const phase of ['connected', 'connecting', 'ended'] as const) {
    const panel = renderPanel('red', { phase, attempt }, floating);
    assert.ok(panel.summary);
    assert.equal(panel.summary.text.trim(), '', 'the tile has no visible state or conversation subtitle');
    assert.equal(panel.summary.children.length, 1, 'the tile contains artwork or the connection pulse only');
    assert.equal(panel.summary.attributes['aria-label'], 'Voice call details');
    assert.equal(panel.summary.attributes['aria-expanded'], 'false');
    assert.ok(panel.status?.attributes.class?.split(' ').includes('sr-only'));
    assert.ok(panel.status?.text.endsWith(' · Original call'));
  }
  const blockedSound = renderPanel('red', { soundBlocked: true });
  assert.ok(blockedSound.button('Enable sound'));
});
