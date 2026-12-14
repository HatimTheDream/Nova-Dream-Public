import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import sharp from 'sharp';
import {
  browserInputSchema,
  type BrowserInput,
  type BrowserActionResult,
  type BrowserObservation,
  type HostBrowserState,
} from '../../packages/domain/host-browser.js';
import type { AssistantTransport } from './gateway.js';
import type { AccessTransport } from './full-access.js';
import { Fault, Store } from './store.js';
const profile = 'nova-work';
type SavedObservation = BrowserObservation & {
  device: string;
  generation: string;
  epoch: string;
  setting?: string;
  fingerprint: string;
};
const stalePage = () => new Fault(409, 'browser_stale', 'Observe this tab again before acting.');
const missingReceipt = () =>
  new Fault(404, 'browser_receipt_unavailable', 'The original browser action could not be confirmed yet.');
type SavedAction = BrowserActionResult & { input: BrowserInput };
const unconfirmed = {
  state: 'unknown',
  message: 'The browser result is unconfirmed. Observe the original page before deciding what to do next.',
} as const;
const validTarget = (id: unknown): id is string =>
  typeof id === 'string' && id.length <= 200 && id.trim().length > 0;

// OpenClaw returns the new tab for open, an acknowledgement for close,
// and the acted-on target for page actions. A dialog may block even an OK reply.
function actionOutcome(input: BrowserInput, reply: unknown): Omit<BrowserActionResult, 'id' | 'at'> {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return unconfirmed;
  const { ok, targetId, blockedByDialog, aborted } = reply as Record<string, unknown>;
  if (blockedByDialog || aborted) return unconfirmed;
  if (input.action !== 'open' && targetId !== undefined && targetId !== input.targetId)
    return unconfirmed;
  if (ok === false) return {
    state: 'failed',
    message: 'The browser rejected this action. Observe the page before requesting another action.',
  };
  if (ok !== true && !(input.action === 'open' && ok === undefined)) return unconfirmed;
  const target = input.action === 'close' ? input.targetId : targetId;
  if (!validTarget(target)) return unconfirmed;
  return {
    state: 'completed',
    message: 'The browser confirmed the action. Observe the page to verify its result.',
    targetId: target,
  };
}

// Stored actions include their original input. A receipt must never echo a
// typed value, URL or any other internal fields to the caller.
function publicResult({ id, state, message, at, targetId }: BrowserActionResult): BrowserActionResult {
  if (state === 'completed' && !validTarget(targetId)) return { id, at, ...unconfirmed };
  return { id, state, message, at, ...(targetId === undefined ? {} : { targetId }) };
}

export class HostBrowser {
  private control?: AccessTransport;
  private connecting?: Promise<AccessTransport>;
  private closed = false;
  private configuring = false;
  private pending = new Map<string, Promise<BrowserActionResult>>();
  private pendingInputs = new Map<string, string>();
  constructor(
    private store: Store,
    private ordinary: AssistantTransport,
    private factory?: () => AccessTransport,
    private configureRuntime?: (enabled: boolean) => Promise<void>,
    private now = Date.now
  ) {
    for (const result of store.internalList<BrowserActionResult>('browser:action:'))
      if (result.state === 'running')
        store.internalWrite('browser:action:' + result.id, {
          ...result,
          state: 'unknown',
          message: 'The browser action was interrupted. Observe the page before requesting another action.',
        });
  }
  private enabled() {
    const setting = this.store.internalRead<{ epoch: string; enabled: boolean }>('browser:setting');
    return !this.configuring && setting?.epoch === this.store.epoch && setting.enabled === true;
  }
  private async client() {
    if (this.closed || !this.enabled() || this.store.recoveryEffectsPaused)
      throw new Fault(409, 'browser_disabled', 'Enable the host browser in Work first.');
    const base = this.ordinary.status();
    if (
      base.state !== 'ready' ||
      !base.url ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(base.url).hostname) ||
      !this.factory
    )
      throw new Fault(503, 'browser_host', 'The managed Assistant must be running on this workspace host.');
    if (
      this.control?.status().state === 'ready' &&
      this.control.status().generation === base.generation &&
      this.control.status().grantedScopes.includes('operator.admin')
    )
      return this.control;
    if (this.connecting) return this.connecting;
    const setting = this.scope().setting;
    this.connecting = (async () => {
      await this.control?.stop();
      if (this.closed || !this.enabled() || this.store.recoveryEffectsPaused || setting !== this.scope().setting)
        throw stalePage();
      const client = this.factory!();
      this.control = client;
      client.start();
      const until = this.now() + 12000;
      while (
        ['connecting', 'unconfigured'].includes(client.status().state) &&
        this.now() < until &&
        !this.closed
      )
        await new Promise((r) => setTimeout(r, 80));
      const state = client.status();
      if (
        this.closed ||
        state.state !== 'ready' ||
        state.generation !== base.generation ||
        this.ordinary.status().generation !== base.generation ||
        !state.grantedScopes.includes('operator.admin')
      )
        throw new Fault(503, 'browser_connection', 'The isolated browser connection is not ready.');
      return client;
    })().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }
  private async call(
    method: string,
    path: string,
    body?: unknown,
    query: Record<string, string> = {},
    authorize?: () => void
  ) {
    const before = this.scope();
    const client = await this.client(),
      generation = client.status().generation;
    const checkScope = () => {
      const current = this.scope(), status = client.status();
      if (
        this.closed || this.store.recoveryEffectsPaused || !this.enabled() || this.control !== client ||
        before.epoch !== current.epoch || before.setting !== current.setting ||
        before.generation !== generation || current.generation !== generation ||
        status.generation !== generation || status.state !== 'ready' || !status.grantedScopes.includes('operator.admin')
      ) throw stalePage();
    };
    checkScope();
    // A control connection can take seconds. Recheck the original authority
    // immediately before dispatch, after every asynchronous prerequisite.
    authorize?.();
    const result = await client.request<any>('browser.request', {
      method,
      path,
      query: { profile, ...query },
      ...(body ? { body } : {}),
      timeoutMs: 20000,
    });
    checkScope();
    return result;
  }
  private async stopControl() {
    const control = this.control;
    this.control = undefined;
    if (!control) return;
    try {
      if (control.status().state === 'ready')
        await control.request('browser.request', {
          method: 'POST', path: '/stop', query: { profile }, timeoutMs: 10000,
        }).catch(() => {});
    } finally {
      await control.stop();
    }
  }
  async configure(
    device: string,
    cmd: { requestId: string; epoch: string; enabled: boolean },
    authorize?: () => void
  ) {
    authorize?.();
    if (!this.configureRuntime)
      throw new Fault(
        409,
        'browser_managed_required',
        'Start Nova’s managed Assistant before enabling its host browser.'
      );
    if (this.configuring)
      throw new Fault(409, 'browser_configuring', 'Wait for the current browser setting to finish.');
    // Revoke immediately. A failed or interrupted opt-in must not become a
    // durable grant, even if the runtime starts again before the next request.
    const setting = { epoch: cmd.epoch, requestId: cmd.requestId, enabled: false };
    const admission = this.store.admit(device, cmd, { type: 'browser.setting', ...cmd }, () =>
      this.store.internalWrite('browser:setting', setting)
    );
    if (!admission.fresh) return this.state(authorize);
    this.configuring = true;
    let granted = false;
    try {
      if (cmd.enabled) {
        await this.configureRuntime(true);
        try {
          authorize?.();
          if (this.closed || this.store.recoveryEffectsPaused || this.store.epoch !== cmd.epoch ||
              this.scope().setting !== cmd.requestId) throw stalePage();
          this.store.internalWrite('browser:setting', { ...setting, enabled: true });
          granted = true;
        } catch (error) {
          await this.configureRuntime(false);
          throw error;
        }
      } else {
        await this.configureRuntime(false);
      }
    } finally {
      try {
        if (!granted) await this.stopControl();
      } finally {
        this.configuring = false;
      }
    }
    return this.state(authorize);
  }
  private disabledState(): HostBrowserState {
    return {
      enabled: false,
      available: !!this.configureRuntime && !this.configuring,
      running: false,
      message: this.configuring ? 'Changing host browser access…' :
        'Use a separate browser on the workspace host. Your personal browser and linked desktop stay separate.',
      tabs: [],
    };
  }
  async state(authorize?: () => void): Promise<HostBrowserState> {
    if (!this.enabled()) return this.disabledState();
    const setting = this.scope().setting;
    try {
      const status = await this.call('GET', '/', undefined, {}, authorize);
      const tabs = status.running ? await this.tabs(authorize) : [];
      authorize?.();
      if (!this.enabled() || setting !== this.scope().setting) throw stalePage();
      return {
        enabled: true,
        available: status.enabled !== false,
        running: status.running === true,
        message: status.running
          ? 'Browser ready on the workspace host.'
          : 'The host browser starts when you open a page.',
        tabs,
      };
    } catch (error) {
      authorize?.();
      if (!this.enabled()) return this.disabledState();
      return {
        enabled: true,
        available: false,
        running: false,
        message:
          error instanceof Fault
            ? error.message
            : 'The host browser is reconnecting or unavailable. Refresh when ready; Chrome or Chromium is required on this host.',
        tabs: [],
      };
    }
  }
  private async tabs(authorize?: () => void) {
    const result = await this.call('GET', '/tabs', undefined, {}, authorize);
    return (Array.isArray(result.tabs) ? result.tabs : [])
      .slice(0, 20)
      .filter((t: any) => typeof t.targetId === 'string')
      .map((t: any) => ({
        id: t.targetId as string,
        title: String(t.title ?? '').slice(0, 300),
        url: String(t.url ?? '').slice(0, 4000),
      }));
  }
  private scope() {
    return {
      generation: this.ordinary.status().generation,
      epoch: this.store.epoch,
      setting: this.store.internalRead<{ requestId: string }>('browser:setting')?.requestId,
    };
  }

  private async tabUrl(targetId: string, authorize?: () => void): Promise<string> {
    const tab = (await this.tabs(authorize)).find((t: { id: string }) => t.id === targetId);
    if (!tab) throw new Fault(409, 'browser_tab', 'The original tab is closed.');
    return tab.url;
  }

  private async pageSnapshot(targetId: string, url: string, authorize?: () => void) {
    const page = await this.call('GET', '/snapshot', undefined, { targetId, format: 'ai', limit: '400' }, authorize);
    if ((page.targetId && page.targetId !== targetId) || (page.url && page.url !== url)) throw stalePage();
    const text = String(page.snapshot ?? 'No readable page content.');
    return { text, fingerprint: createHash('sha256').update(text).digest('hex') };
  }

  private async checkTarget(device: string, input: Extract<BrowserInput, { targetId: string }>, authorize: () => void) {
    const url = await this.tabUrl(input.targetId, authorize);
    if (!('observationId' in input)) return;
    const key = 'browser:tab:' + input.targetId;
    const saved = this.store.internalRead<SavedObservation>('browser:observation:' + input.observationId);
    if (!saved || saved.device !== device || saved.targetId !== input.targetId || saved.url !== url)
      throw stalePage();
    const validate = () => {
      const scope = this.scope();
      if (
        saved.epoch !== scope.epoch ||
        saved.generation !== scope.generation ||
        saved.setting !== scope.setting ||
        this.now() - saved.at > 120000 ||
        this.store.internalRead(key) !== input.observationId
      )
        throw stalePage();
    };
    validate();
    if ('ref' in input && !saved.text.includes('[ref=' + input.ref + ']')) throw stalePage();

    // A single-page app can replace every control without changing its URL.
    // Compare the entire snapshot, even text beyond the display cutoff.
    const fresh = await this.pageSnapshot(input.targetId, url, authorize);
    if (fresh.fingerprint !== saved.fingerprint) throw stalePage();
    return validate;
  }

  async observe(device: string, targetId: string, authorize?: () => void): Promise<BrowserObservation> {
    const url = await this.tabUrl(targetId, authorize);
    const captured = this.scope();
    const page = await this.pageSnapshot(targetId, url, authorize);
    const id = randomUUID();
    const observation: BrowserObservation = {
      id,
      targetId,
      url,
      text: page.text.slice(0, 50000),
      at: this.now(),
    };
    try {
      const screenshot = await this.call('POST', '/screenshot', { targetId, type: 'jpeg', fullPage: false }, {}, authorize);
      if (typeof screenshot.path === 'string') {
        const root = await realpath(join(this.store.directory, 'openclaw-runtime')),
          path = await realpath(screenshot.path);
        if (!path.startsWith(root + sep) || (await stat(path)).size > 10 * 1024 * 1024)
          throw Error('Screenshot location is not owned by this runtime.');
        const { data, info } = await sharp(await readFile(path))
          .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 65 })
          .toBuffer({ resolveWithObject: true });
        if (data.length <= 680000) {
          observation.image = {
            mimeType: 'image/jpeg',
            data: data.toString('base64'),
            width: info.width,
            height: info.height,
          };
        }
      }
    } catch {
      /* Text remains an actual observation when a screenshot is unavailable. */
    }
    const endUrl = await this.tabUrl(targetId, authorize);
    // A late capture must not replace a still-valid observation after revocation.
    authorize?.();
    const end = this.scope();
    if (
      endUrl !== url ||
      end.generation !== captured.generation ||
      end.epoch !== captured.epoch ||
      end.setting !== captured.setting
    )
      throw stalePage();
    const key = 'browser:tab:' + targetId;
    const previous = this.store.internalRead<string>(key);
    this.store.internalWrite('browser:observation:' + id, {
      ...observation,
      ...captured,
      device,
      fingerprint: page.fingerprint,
      image: undefined,
    });
    this.store.internalWrite(key, id);
    if (previous) this.store.internalDelete('browser:observation:' + previous);
    for (const old of this.store.internalList<BrowserObservation>('browser:observation:')) {
      if (old.at < this.now() - 600000) this.store.internalDelete('browser:observation:' + old.id);
    }
    return observation;
  }
  result(id: string) {
    const result = this.store.internalRead<BrowserActionResult>('browser:action:' + id);
    if (!result) throw new Fault(404, 'browser_action', 'This original browser action is unavailable.');
    return publicResult(result);
  }
  receipt(device: string, cmd: { requestId: string; epoch: string; input: BrowserInput }): BrowserActionResult {
    // Admission precedes tab checks. A lost request, or admission alone,
    // cannot prove that the browser did or did not perform the action.
    const admitted = this.store.replayAdmission<{ accepted: boolean }>(
      device, cmd, { type: 'browser.action', ...cmd }
    );
    if (admitted?.accepted !== true) throw missingReceipt();
    const id = cmd.requestId;
    const saved = this.store.internalRead<SavedAction>('browser:action:' + id);
    const input = JSON.stringify(cmd.input);
    const running = this.pending.has(id) && this.pendingInputs.get(id) === input;
    if (!saved) {
      if (!running) throw missingReceipt();
      return { id, state: 'running', at: this.now(), message: 'Checking the original browser action.' };
    }
    if (
      saved.id !== id || JSON.stringify(saved.input) !== input ||
      !['running', 'completed', 'failed', 'unknown'].includes(saved.state) ||
      typeof saved.message !== 'string' || !Number.isFinite(saved.at) ||
      (saved.targetId !== undefined && (typeof saved.targetId !== 'string' ||
        ('targetId' in cmd.input && saved.targetId !== cmd.input.targetId)))
    ) throw missingReceipt();
    if (saved.state === 'running' && !running)
      return { id, state: 'unknown', at: saved.at, message: 'The original browser action is unconfirmed. Inspect the page before continuing.' };
    return publicResult(saved);
  }
  async act(
    device: string,
    id: string,
    raw: unknown,
    authorize: () => void = () => {}
  ): Promise<BrowserActionResult> {
    const input = browserInputSchema.parse(raw);
    const saved = this.store.internalRead<SavedAction>('browser:action:' + id);
    if (saved) {
      if (saved.id !== id || JSON.stringify(saved.input) !== JSON.stringify(input))
        throw new Fault(409, 'browser_reused', 'This browser action identity belongs to different input.');
      return this.pending.get(id) ?? publicResult(saved);
    }
    if (this.pending.has(id)) {
      if (this.pendingInputs.get(id) !== JSON.stringify(input))
        throw new Fault(409, 'browser_reused', 'This browser action identity belongs to different input.');
      return this.pending.get(id)!;
    }
    authorize();
    if (this.closed || !this.enabled() || this.store.recoveryEffectsPaused)
      throw new Fault(409, 'browser_disabled', 'Enable the host browser in Work first.');
    const work = (async () => {
      if ('targetId' in input) {
        const validate = await this.checkTarget(device, input, authorize);
        validate?.();
      }
      authorize();
      let result: BrowserActionResult = {
        id,
        state: 'running',
        message: 'Browser action started.',
        at: this.now(),
      };
      this.store.internalWrite('browser:action:' + id, { ...result, input });
      if ('targetId' in input) this.store.internalDelete('browser:tab:' + input.targetId);
      try {
        const dispatch = (method: string, path: string, body?: unknown) =>
          this.call(method, path, body, {}, authorize);
        let response: unknown;
        if (input.action === 'open') response = await dispatch('POST', '/tabs/open', { url: input.url });
        else if (input.action === 'close')
          response = await dispatch('DELETE', '/tabs/' + encodeURIComponent(input.targetId));
        else if (input.action === 'navigate')
          response = await dispatch('POST', '/navigate', { targetId: input.targetId, url: input.url });
        else {
          const { action, observationId, ...args } = input;
          response = await dispatch('POST', '/act', {
            ...args,
            kind: action === 'scroll' ? 'scrollIntoView' : action,
            ...(action === 'type' ? { submit: false } : {}),
          });
        }
        result = { ...result, ...actionOutcome(input, response) };
      } catch {
        result = { ...result, ...unconfirmed };
      }
      this.store.internalWrite('browser:action:' + id, { ...result, input });
      return result;
    })();
    this.pending.set(id, work);
    this.pendingInputs.set(id, JSON.stringify(input));
    try {
      return await work;
    } finally {
      this.pending.delete(id);
      this.pendingInputs.delete(id);
    }
  }
  async close() {
    this.closed = true;
    await this.control?.stop();
    await Promise.allSettled(this.pending.values());
  }
}
