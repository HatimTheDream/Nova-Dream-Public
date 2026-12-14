import { useEffect, useRef, useState } from 'react';
import type {
  BrowserActionResult,
  BrowserObservation,
  HostBrowserState,
} from '../../../packages/domain/host-browser';
import { readLocal, request, saveLocal } from './api';
import './work-tools.css';
import { validBrowserUrl } from '../../../packages/domain/work-input';
import { workRequestRejected } from './work-request';

type TabAction = { action: 'open'; url: string } | { action: 'close'; targetId: string };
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
  const flight = useRef(false),
    poll = useRef<AbortController | null>(null),
    heading = useRef<HTMLElement>(null);

  function updateTabs(next: HostBrowserState) {
    setState(next);
    setReadError('');
    if (!next.enabled) setObservation(undefined);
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
  async function run(work: () => Promise<void>) {
    if (flight.current) return;
    flight.current = true;
    stopPoll();
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const enable = (enabled: boolean) =>
    run(async () => {
      updateTabs(
        await request<HostBrowserState>(
          'work/browser/configure',
          { requestId: crypto.randomUUID(), epoch, enabled },
          undefined,
          40000
        )
      );
    });
  function releaseRequest() {
    if (saveLocal(key, null)) setPending(undefined);
    else setError('Free browser storage to clear the kept request.');
  }
  const act = (input: TabAction) =>
    run(async () => {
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
      const cmd = pending ?? { requestId: crypto.randomUUID(), epoch, input };
      if (!saveLocal(key, cmd)) throw Error('Free browser storage before changing tabs.');
      setPending(cmd);
      try {
        const response = await request<BrowserActionResult>('work/browser/action', cmd, undefined, 40000);
        setResult(response);
        if (response.state !== 'running') releaseRequest();
        if (
          response.state === 'completed' &&
          cmd.input.action === 'close' &&
          observation?.targetId === cmd.input.targetId
        )
          setObservation(undefined);
        await refresh();
      } catch (e) {
        if (workRequestRejected(e)) releaseRequest();
        throw e;
      }
    });
  const observe = (target: string) =>
    run(async () => {
      const page = await request<BrowserObservation>(
        'work/browser/observe?target=' + encodeURIComponent(target),
        undefined,
        undefined,
        60000
      );
      if (page.targetId !== target) throw Error('Refresh the tabs and inspect the page again.');
      setObservation(page);
      setQuery('');
    });

  const tab = state?.tabs.find((item) => item.id === observation?.targetId);
  const unavailable = !!readError || !state?.available || !tab;
  const moved = tab?.url !== observation?.url;
  const term = query.trim().toLowerCase();
  const lines = observation?.text.split('\n') ?? [];
  const matches = term ? lines.filter((line) => line.toLowerCase().includes(term)) : lines;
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
          {(unavailable || moved) && (
            <p role="status" className="notice">
              {unavailable
                ? 'Previous snapshot. The tab is unavailable.'
                : 'This tab has moved. The snapshot shows the previous page.'}
            </p>
          )}
          {observation.image && (
            <img
              alt="Observed page in the host browser"
              src={'data:' + observation.image.mimeType + ';base64,' + observation.image.data}
            />
          )}
          <details>
            <summary>Readable page &amp; element references</summary>
            <input
              type="search"
              aria-label="Filter captured lines"
              placeholder="Find text or references…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <p className="metadata" role="status">
              {matches.length} of {lines.length} lines
            </p>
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
