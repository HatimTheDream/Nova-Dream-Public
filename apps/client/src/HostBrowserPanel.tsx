import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  BrowserActionResult,
  BrowserInput,
  BrowserObservation,
  HostBrowserState,
} from '../../../packages/domain/host-browser';
import { readLocal, request, saveLocal } from './api';
import './work-tools.css';
import { validBrowserUrl } from '../../../packages/domain/work-input';
import { workRequestRejected } from './work-request';
import { indexBrowserSnapshot } from './browser-snapshot';
import { Dialog } from './ui';

type TabAction = Extract<BrowserInput, { action: 'open' | 'close' | 'scroll' }>;
type TabRequest = { requestId: string; epoch: string; input: TabAction };

export function HostBrowserPanel({ epoch, active = true }: { epoch: string; active?: boolean }) {
  const key = 'e3:host-browser:' + epoch;
  const [state, setState] = useState<HostBrowserState>();
  const [observation, setObservation] = useState<BrowserObservation>();
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [result, setResult] = useState<BrowserActionResult>();
  const [pending, setPending] = useState<TabRequest | undefined>(() => readLocal(key));
  const [query, setQuery] = useState(''),
    [readError, setReadError] = useState('');
  const [selectedRef, setSelectedRef] = useState('');
  const [usedSnapshot, setUsedSnapshot] = useState('');
  const [enlarged, setEnlarged] = useState<string>();
  const lifetime = useRef(0);
  const flight = useRef(false),
    poll = useRef<AbortController | null>(null),
    heading = useRef<HTMLElement>(null);

  function updateTabs(next: HostBrowserState) {
    setState(next);
    setReadError('');
    if (!next.enabled) {
      setEnlarged(undefined);
      setObservation(undefined);
      setQuery('');
      setSelectedRef('');
    }
  }
  function stopPoll() {
    poll.current?.abort();
    poll.current = null;
  }
  async function refresh() {
    if (poll.current) return;
    const controller = new AbortController();
    poll.current = controller;
    try {
      const next = await request<HostBrowserState>('work/browser', undefined, controller.signal, 40000);
      if (!controller.signal.aborted) updateTabs(next);
    } catch (e) {
      if (!controller.signal.aborted) setReadError((e as Error).message);
    } finally {
      if (poll.current === controller) poll.current = null;
    }
  }
  // Leaving and returning to the same tab must retire earlier reads too.
  useLayoutEffect(() => {
    setEnlarged(undefined);
    return () => {
      lifetime.current++;
      stopPoll();
    };
  }, [epoch, active]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = setInterval(() => {
      if (!flight.current) void refresh();
    }, 15000);
    return () => {
      clearInterval(timer);
      stopPoll();
    };
  }, [epoch, active]);
  useEffect(() => {
    if (active) heading.current?.focus();
  }, [observation?.id]);

  // Ignore a second activation before React has rendered the disabled controls.
  async function run(work: (current: () => boolean) => Promise<void>) {
    if (flight.current) return;
    const ticket = lifetime.current;
    const current = () => lifetime.current === ticket;
    flight.current = true;
    stopPoll();
    setBusy(true);
    setError('');
    try {
      await work(current);
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const enable = (enabled: boolean) =>
    run(async (current) => {
      const next = await request<HostBrowserState>(
        'work/browser/configure',
        { requestId: crypto.randomUUID(), epoch, enabled },
        undefined,
        40000
      );
      if (current()) updateTabs(next);
    });
  function releaseRequest(command: TabRequest) {
    if (readLocal<TabRequest>(key)?.requestId !== command.requestId) {
      setError('The kept browser request changed. Reopen this panel to check it.');
      return;
    }
    if (saveLocal(key, null)) setPending(undefined);
    else setError('Free browser storage to clear the kept request.');
  }
  async function capture(current: () => boolean, target: string, previous?: BrowserObservation) {
    setEnlarged(undefined);
    const page = await request<BrowserObservation>(
      'work/browser/observe?target=' + encodeURIComponent(target),
      undefined,
      undefined,
      60000
    );
    if (!current()) return;
    if (page.targetId !== target || !page.id || page.id === previous?.id)
      throw Error('Refresh the tabs and inspect the page again.');
    setObservation(page);
    setSelectedRef('');
    if (page.url !== previous?.url) setQuery('');
  }
  const act = (input: TabAction) =>
    run(async (current) => {
      if (
        pending &&
        (pending.epoch !== epoch ||
          !pending.requestId ||
          !['open', 'close', 'scroll'].includes(pending.input?.action))
      )
        throw Error('This browser request could not be verified. It was kept without sending.');
      if (
        !pending &&
        !(input.action === 'open'
          ? validBrowserUrl(input.url)
          : input.targetId.length > 0 && input.targetId.length <= 200)
      ) {
        setError(
          input.action === 'open'
            ? 'Use HTTP or HTTPS without credentials (up to 4,000 characters).'
            : 'Refresh the browser tabs and try again.'
        );
        return;
      }
      if (
        !pending &&
        input.action === 'scroll' &&
        (!canScroll ||
          input.observationId !== observation?.id ||
          input.targetId !== tab?.id ||
          input.ref !== selectedRef ||
          !options.some(([ref]) => ref === input.ref))
      )
        return;
      const cmd = pending ?? { requestId: crypto.randomUUID(), epoch, input };
      const retained = readLocal<TabRequest>(key);
      if (retained && JSON.stringify(retained) !== JSON.stringify(cmd))
        throw Error('Another browser request is kept. Reopen this panel to check it.');
      if (!saveLocal(key, cmd)) throw Error('Free browser storage before continuing.');
      setPending(cmd);
      setResult(undefined);
      const scroll = cmd.input.action === 'scroll' ? cmd.input : undefined;
      if (scroll) setUsedSnapshot(scroll.observationId);
      let response: BrowserActionResult;
      try {
        response = await request<BrowserActionResult>('work/browser/action', cmd, undefined, 40000);
      } catch (e) {
        if (current() && workRequestRejected(e)) releaseRequest(cmd);
        throw e;
      }
      if (!current()) return;
      if (
        response.id !== cmd.requestId ||
        !['running', 'completed', 'failed', 'unknown'].includes(response.state)
      )
        throw Error('Check the original browser request to confirm its result.');
      setResult(response);
      if (response.state !== 'running') releaseRequest(cmd);
      if (
        response.state === 'completed' &&
        cmd.input.action === 'close' &&
        observation?.targetId === cmd.input.targetId
      )
        setObservation(undefined);
      // Only follow this exact, acknowledged action with a read. An original
      // request checked after changing tabs must not replace the current view.
      if (
        scroll &&
        response.state === 'completed' &&
        response.targetId === scroll.targetId &&
        observation?.id === scroll.observationId &&
        active
      ) {
        await capture(current, scroll.targetId, observation);
        if (current()) setResult(undefined);
      }
      if (current() && active) await refresh();
    });
  const observe = (target: string) =>
    run((current) => capture(current, target, target === observation?.targetId ? observation : undefined));

  const tab = state?.tabs.find((item) => item.id === observation?.targetId);
  const unavailable = !!readError || !state?.available || !tab;
  const moved = tab?.url !== observation?.url;
  useEffect(() => {
    if (unavailable || moved) setEnlarged(undefined);
  }, [unavailable, moved]);
  const term = query.trim().toLowerCase();
  const { lines, controls } = useMemo(() => indexBrowserSnapshot(observation?.text), [observation?.text]);
  const matches = useMemo(
    () => (term ? lines.filter((line) => line.toLowerCase().includes(term)) : lines),
    [lines, term]
  );
  const options = useMemo(
    () => [...controls].filter(([, line]) => line.toLowerCase().includes(term)),
    [controls, term]
  );
  const used = usedSnapshot === observation?.id;
  const canScroll = active && state?.enabled && !unavailable && !moved && !used && !pending && !busy;
  const screenshot =
    observation?.image && 'data:' + observation.image.mimeType + ';base64,' + observation.image.data;
  return (
    <section className="host-browser-panel">
      <div className="section-heading">
        <h3>Host browser</h3>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      <p className="metadata">{state?.message ?? 'Checking browser availability…'}</p>
      <p className="metadata">
        Ask Nova to browse or test a website. Choose a tab to inspect a snapshot from the separate host
        browser.
      </p>
      <button type="button" disabled={busy || !state} onClick={() => void enable(!state?.enabled)}>
        {state?.enabled ? 'Turn browser off' : 'Enable host browser'}
      </button>
      {state?.enabled && (
        <>
          <form
            className="browser-address"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pending) void act({ action: 'open', url });
            }}
          >
            <label>
              Website address
              <input
                type="url"
                required
                placeholder="https://example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <button disabled={busy || !!pending || !url}>Open page</button>
          </form>
          <div className="browser-tabs">
            {state.tabs.map((item) => (
              <div className="browser-tab-row" key={item.id}>
                <button
                  type="button"
                  aria-current={item === tab && !moved && !unavailable}
                  disabled={busy}
                  onClick={() => void observe(item.id)}
                >
                  <strong>{item.title || 'Untitled page'}</strong>
                  <small>{item.url}</small>
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'Close ' + (item.title || 'page')}
                  disabled={busy || !!pending}
                  onClick={() => void act({ action: 'close', targetId: item.id })}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {pending && (
        <div className="notice">
          <div>
            <p>The original browser request is kept.</p>
            <button disabled={busy} onClick={() => void act(pending.input)}>
              Check original request
            </button>
          </div>
        </div>
      )}
      {result && (
        <p role="status" className="metadata">
          {result.message}
        </p>
      )}
      {busy && (
        <p role="status" className="metadata">
          Checking the host browser…
        </p>
      )}
      {observation && state?.enabled && (
        <div className="browser-observation">
          <div className="section-heading">
            <strong ref={heading} tabIndex={-1}>
              {(!moved && tab?.title) || 'Page snapshot'}
            </strong>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() => void observe(observation.targetId)}
            >
              Observe again
            </button>
          </div>
          <p className="metadata">
            Captured {new Date(observation.at).toLocaleString()} · {observation.url}
          </p>
          {(unavailable || moved || used) && (
            <p role="status" className="notice">
              {unavailable
                ? 'Previous snapshot. The tab is unavailable.'
                : moved
                  ? 'This tab has moved. The snapshot shows the previous page.'
                  : 'Previous snapshot. Observe again for current page controls.'}
            </p>
          )}
          {screenshot && (
            <button
              type="button"
              className="browser-thumbnail"
              aria-haspopup="dialog"
              aria-label="Enlarge screenshot"
              onClick={() => setEnlarged(observation.id)}
            >
              <img alt="Observed page in the host browser" src={screenshot} />
              <span>Enlarge</span>
            </button>
          )}
          {screenshot && active && !unavailable && !moved && enlarged === observation.id && (
            <Dialog title="Captured screenshot" close={() => setEnlarged(undefined)}>
              <p className="metadata">
                {new Date(observation.at).toLocaleString()} · {observation.url}
              </p>
              <div className="browser-full-size" role="region" aria-label="Full-size screenshot" tabIndex={0}>
                <img alt="Observed page in the host browser" src={screenshot} />
              </div>
            </Dialog>
          )}
          <details>
            <summary>Readable page &amp; element references</summary>
            <input
              type="search"
              aria-label="Filter captured lines"
              placeholder="Find text or references…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedRef('');
              }}
            />
            <p className="metadata" role="status">
              {matches.length} of {lines.length} lines
            </p>
            {options.length > 0 && !unavailable && !moved && !used && (
              <div className="browser-scroll">
                <select
                  aria-label="Page element to show"
                  value={selectedRef}
                  disabled={!canScroll}
                  onChange={(event) => setSelectedRef(event.target.value)}
                >
                  <option value="">Choose a page element</option>
                  {options.map(([ref, line]) => (
                    <option key={ref} value={ref}>
                      {ref} ·{' '}
                      {line
                        .replace(/^\s*-\s*/, '')
                        .split('[ref=')[0]
                        .trim()
                        .slice(0, 120)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!canScroll || !selectedRef}
                  title="Scroll to this element and capture the page without clicking"
                  onClick={() =>
                    void act({
                      action: 'scroll',
                      ref: selectedRef,
                      targetId: observation.targetId,
                      observationId: observation.id,
                    })
                  }
                >
                  Show on page
                </button>
              </div>
            )}
            <pre tabIndex={0}>{matches.join('\n')}</pre>
          </details>
        </div>
      )}
      {(error || readError) && (
        <p role="alert" className="field-error">
          {error || readError}
        </p>
      )}
    </section>
  );
}
