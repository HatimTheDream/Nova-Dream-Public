import { z } from 'zod';
import { newerAgentVersion, regularOpenClawNotes, regularOpenClawVersion } from '../../packages/domain/openclaw-version.js';
export { newerAgentVersion } from '../../packages/domain/openclaw-version.js';
import type { AgentUpdateStatus } from '../../packages/domain/software-update.js';

const source = 'https://api.github.com/repos/openclaw/openclaw/releases/latest';
const timestamp = z.number().int().nonnegative();
const cacheSchema = z.object({
  version: z.string().refine(value => !!regularOpenClawNotes(value)).optional(),
  checkedAt: timestamp.optional(), attemptedAt: timestamp, error: z.boolean(),
}).strict();
type Cache = z.infer<typeof cacheSchema>;

/** Public release discovery is informational. Only the separate signed Nova
 * manifest can authorize installing an exact compatible pair. */
export class OpenClawUpdateFeed {
  private cache: Cache = { attemptedAt: 0, error: false };
  private pending?: Promise<void>;
  private stopped = false;
  private controller?: AbortController;
  constructor(private readonly options: { installed(): string | undefined; read(): unknown; write(value: unknown): void; fetch?: typeof globalThis.fetch; now?: () => number }) {
    try { const saved = cacheSchema.safeParse(options.read()); if (saved.success) this.cache = saved.data; } catch { this.cache.error = true; }
  }
  private now() { return this.options.now?.() ?? Date.now(); }
  status(): AgentUpdateStatus {
    const installed = this.options.installed(), checkedAt = this.cache.checkedAt, now = this.now();
    if (this.pending) return { state: 'checking', ...(checkedAt === undefined ? {} : { checkedAt }) };
    if (this.stopped || this.cache.error || !installed || !regularOpenClawVersion(installed) || !this.cache.version
      || checkedAt === undefined || this.cache.attemptedAt > checkedAt || now < checkedAt || now - checkedAt > 36 * 3_600_000) return { state: 'unavailable', ...(checkedAt === undefined ? {} : { checkedAt }) };
    return { state: newerAgentVersion(this.cache.version, installed) ? 'available' : 'current', version: this.cache.version, checkedAt, releaseNotesUrl: regularOpenClawNotes(this.cache.version) };
  }
  check(manual = false): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.pending) return this.pending;
    const age = this.now() - this.cache.attemptedAt;
    if (this.cache.attemptedAt && age >= 0 && age < (manual ? 5 * 60_000 : 24 * 3_600_000)) return Promise.resolve();
    this.pending = this.load().finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async load() {
    // An interrupted check must not revive a previous "current" result on restart.
    this.cache = { ...this.cache, attemptedAt: this.now(), error: true };
    const controller = new AbortController(); this.controller = controller;
    const timer = setTimeout(() => controller.abort(), 10_000); timer.unref?.();
    try {
      this.options.write(this.cache);
      const response = await (this.options.fetch ?? globalThis.fetch)(source, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', redirect: 'error', signal: controller.signal });
      controller.signal.throwIfAborted();
      if (response.status !== 200 || response.redirected || response.url && response.url !== source || !response.body) throw Error('Release check unavailable');
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try {
        while (true) { const { done, value } = await reader.read(); controller.signal.throwIfAborted(); if (done) break; size += value.byteLength; if (size > 128 * 1024) throw Error('Release response too large'); chunks.push(value); }
      } finally { await reader.cancel().catch(() => {}); }
      controller.signal.throwIfAborted();
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      if (value.draft !== false || value.prerelease !== false || typeof value.tag_name !== 'string' || !value.tag_name.startsWith('v')) throw Error('Invalid stable release');
      const version = value.tag_name.slice(1), notes = regularOpenClawNotes(version);
      if (!notes || value.html_url !== notes) throw Error('Unexpected release origin');
      const checkedAt = this.now();
      if (checkedAt < this.cache.attemptedAt) throw Error('Clock changed during release check');
      if (this.cache.version && this.cache.checkedAt !== undefined && checkedAt >= this.cache.checkedAt
        && checkedAt - this.cache.checkedAt <= 36 * 3_600_000 && newerAgentVersion(this.cache.version, version)) {
        throw Error('Unconfirmed release order');
      }
      this.cache = { version, checkedAt, attemptedAt: this.cache.attemptedAt, error: false };
      this.options.write(this.cache);
    } catch {
      if (this.stopped) return;
      this.cache = { ...this.cache, error: true };
      try { this.options.write(this.cache); } catch { /* Do not claim a successful check. */ }
    }
    finally { clearTimeout(timer); if (this.controller === controller) this.controller = undefined; }
  }
  stop() { this.stopped = true; this.controller?.abort(); }
}
