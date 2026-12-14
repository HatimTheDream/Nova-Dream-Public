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
    return (
      this.store.internalRead<{ epoch: string; enabled: boolean }>('browser:setting')?.epoch ===
        this.store.epoch && this.store.internalRead<{ enabled: boolean }>('browser:setting')?.enabled === true
    );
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
    this.connecting = (async () => {
      await this.control?.stop();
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
    const current = this.scope();
    if (
      this.closed ||
      this.store.recoveryEffectsPaused ||
      !this.enabled() ||
      this.control !== client ||
      before.epoch !== current.epoch ||
      before.setting !== current.setting ||
      before.generation !== generation ||
      current.generation !== generation ||
      client.status().state !== 'ready' ||
      !client.status().grantedScopes.includes('operator.admin')
    )
      throw stalePage();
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
    if (this.closed || !this.enabled() || generation !== this.ordinary.status().generation)
      throw Error('The browser connection changed before the result was confirmed.');
    return result;
  }
  async configure(device: string, cmd: { requestId: string; epoch: string; enabled: boolean }) {
    if (!this.configureRuntime)
      throw new Fault(
        409,
        'browser_managed_required',
        'Start Nova’s managed Assistant before enabling its host browser.'
      );
    if (this.configuring)
      throw new Fault(409, 'browser_configuring', 'Wait for the current browser setting to finish.');
    const previous = this.store.internalRead('browser:setting');
    this.store.admit(device, cmd, { type: 'browser.setting', ...cmd }, () =>
      this.store.internalWrite('browser:setting', {
        epoch: cmd.epoch,
        enabled: cmd.enabled,
        requestId: cmd.requestId,
      })
    );
    if (this.store.internalRead<{ requestId: string }>('browser:setting')?.requestId !== cmd.requestId)
      return this.state();
    this.configuring = true;
    try {
      await this.configureRuntime(cmd.enabled);
      if (!cmd.enabled) {
        if (this.control?.status().state === 'ready')
          await this.control
            .request('browser.request', {
              method: 'POST',
              path: '/stop',
              query: { profile },
              timeoutMs: 10000,
            })
            .catch(() => {});
        await this.control?.stop();
        this.control = undefined;
      }
    } catch (error) {
      if (cmd.enabled && previous) this.store.internalWrite('browser:setting', previous);
      else this.store.internalWrite('browser:setting', { epoch: cmd.epoch, enabled: false });
      throw error;
    } finally {
      this.configuring = false;
    }
    return this.state();
  }
  async state(): Promise<HostBrowserState> {
    if (!this.enabled())
      return {
        enabled: false,
        available: !!this.configureRuntime,
        running: false,
        message:
          'Use a separate browser on the workspace host. Your personal browser and linked desktop stay separate.',
        tabs: [],
      };
    try {
      const status = await this.call('GET', '/');
      const tabs = status.running ? await this.tabs() : [];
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
  private async tabs() {
    const result = await this.call('GET', '/tabs');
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

  private async tabUrl(targetId: string): Promise<string> {
    const tab = (await this.tabs()).find((t: { id: string }) => t.id === targetId);
    if (!tab) throw new Fault(409, 'browser_tab', 'The original tab is closed.');
    return tab.url;
  }

  private async pageSnapshot(targetId: string, url: string) {
    const page = await this.call('GET', '/snapshot', undefined, { targetId, format: 'ai', limit: '400' });
    if ((page.targetId && page.targetId !== targetId) || (page.url && page.url !== url)) throw stalePage();
    const text = String(page.snapshot ?? 'No readable page content.');
    return { text, fingerprint: createHash('sha256').update(text).digest('hex') };
  }

  private async checkTarget(device: string, input: Extract<BrowserInput, { targetId: string }>) {
    const url = await this.tabUrl(input.targetId);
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
    const fresh = await this.pageSnapshot(input.targetId, url);
    if (fresh.fingerprint !== saved.fingerprint) throw stalePage();
    return validate;
  }

  async observe(device: string, targetId: string): Promise<BrowserObservation> {
    const url = await this.tabUrl(targetId);
    const captured = this.scope();
    const page = await this.pageSnapshot(targetId, url);
    const id = randomUUID();
    const observation: BrowserObservation = {
      id,
      targetId,
      url,
      text: page.text.slice(0, 50000),
      at: this.now(),
    };
    try {
      const screenshot = await this.call('POST', '/screenshot', { targetId, type: 'jpeg', fullPage: false });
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
    const endUrl = await this.tabUrl(targetId);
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
    return result;
  }
  async act(
    device: string,
    id: string,
    raw: unknown,
    authorize: () => void = () => {}
  ): Promise<BrowserActionResult> {
    const input = browserInputSchema.parse(raw);
    const saved = this.store.internalRead<BrowserActionResult & { input: unknown }>('browser:action:' + id);
    if (saved) {
      if (JSON.stringify(saved.input) !== JSON.stringify(input))
        throw new Fault(409, 'browser_reused', 'This browser action identity belongs to different input.');
      return this.pending.get(id) ?? saved;
    }
    if (this.pending.has(id)) {
      if (this.pendingInputs.get(id) !== JSON.stringify(input))
        throw new Fault(409, 'browser_reused', 'This browser action identity belongs to different input.');
      return this.pending.get(id)!;
    }
    authorize();
    const work = (async () => {
      if ('targetId' in input) {
        const validate = await this.checkTarget(device, input);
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
        let response: any;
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
        result =
          response?.ok === false
            ? {
                ...result,
                state: 'failed',
                message:
                  'The browser rejected this action. Observe the page before requesting another action.',
              }
            : {
                ...result,
                state: 'completed',
                message: 'The browser confirmed the action. Observe the page to verify its result.',
                targetId:
                  input.action === 'open'
                    ? response.targetId
                    : 'targetId' in input
                      ? input.targetId
                      : undefined,
              };
      } catch (error) {
        result = {
          ...result,
          state: 'unknown',
          message:
            'The browser result is unconfirmed. Observe the original page before deciding what to do next.',
        };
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
