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
import { browserQuote, indexBrowserSnapshot, readableBrowserLine } from './browser-snapshot';
import { withLocalLock } from './local-lock';
import { Device, RefreshCw, X } from './icons';
import { Dialog } from './ui';

type TabAction = Extract<BrowserInput, { action: 'open' | 'close' | 'scroll' }>;
type TabRequest = { requestId: string; epoch: string; input: TabAction };

const changed = 'Another window changed this request. Refresh to check it.';
const expired = (page: BrowserObservation) => Date.now() - page.at >= 120_000;

function sameRequest(key: string, expected?: TabRequest) {
  const text = localStorage.getItem(key);
  return expected ? text === JSON.stringify(expected) : text === null || text === 'null';
}

type BrowserPanelProps = {
  epoch: string;
  active?: boolean;
  draftId?: string;
  draftRoom?: number;
  quote?: (text: string) => void;
};

export function HostBrowserPanel({ epoch, active = true, draftId, draftRoom = 100000, quote }: BrowserPanelProps) {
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
  const [dismissing, setDismissing] = useState(false);
  const [references, setReferences] = useState(false);
  const [quoting, setQuoting] = useState<{ draft: string; text: string }>();
  const lifetime = useRef(0);
  const flight = useRef(false),
    poll = useRef<AbortController | null>(null),
    heading = useRef<HTMLElement>(null);

  function invalidate(id?: string) {
    setSelectedRef('');
    setEnlarged(undefined);
    setQuoting(undefined);
    if (id) setUsedSnapshot(id);
  }
  function resetPage() {
    invalidate();
    setObservation(undefined);
    setQuery('');
    setReferences(false);
  }
  function clearConfirmation() {
    setResult(previous => previous?.state === 'completed' || previous?.state === 'failed' ? undefined : previous);
  }
  function updateTabs(next: HostBrowserState) {
    setState(next);
    setReadError('');
    if (!next.enabled) {
      resetPage();
      clearConfirmation();
    }
    setPending(readLocal(key));
  }
  function stopPoll() {
    poll.current?.abort();
    poll.current = null;
  }
  async function refresh() {
    if (poll.current || !active || globalThis.document?.hidden) return;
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
  // A tab can change while the panel is hidden. Start with a fresh permission read.
  useLayoutEffect(() => {
    if (!active) {
      setState(undefined);
      resetPage();
    }
    return () => {
      lifetime.current++;
      stopPoll();
    };
  }, [epoch, active]);
  useEffect(() => {
    if (!active) return;
    const visible = () => {
      if (!document.hidden) return void refresh();
      lifetime.current++;
      stopPoll();
      setState(undefined);
      resetPage();
    };
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setPending(readLocal(key));
        setResult(undefined);
        setError('');
        setDismissing(false);
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!flight.current) void refresh();
    }, 15000);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('storage', sync);
    return () => {
      clearInterval(timer);
      stopPoll();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('storage', sync);
    };
  }, [epoch, active, key]);
  useEffect(() => {
    if (active) heading.current?.focus();
  }, [observation?.id]);

  const tab = state?.tabs.find(item => item.id === observation?.targetId);
  const unavailable = !!readError || !state?.available || !tab;
  const moved = tab?.url !== observation?.url;
  const used = !!observation && (usedSnapshot === observation.id || expired(observation));
  // Losing the tab even once retires its old references, including A → B → A.
  useEffect(() => {
    if (!observation) return;
    if (moved || unavailable || used) return invalidate(observation.id);
    const timer = setTimeout(() => invalidate(observation.id),
      Math.max(0, observation.at + 120_000 - Date.now()));
    return () => clearTimeout(timer);
  }, [observation, moved, unavailable, used]);

  async function run(work: (current: () => boolean) => Promise<void>) {
    if (flight.current || !active) return;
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
    run(async current => {
      if (!enabled) resetPage();
      try {
        const next = await request<HostBrowserState>(
          'work/browser/configure', { requestId: crypto.randomUUID(), epoch, enabled }, undefined, 40000
        );
        if (current()) updateTabs(next);
      } catch (error) {
        if (current()) await refresh();
        throw error;
      }
    });

  async function capture(current: () => boolean, target: string, previous?: BrowserObservation) {
    invalidate(previous?.id);
    const page = await request<BrowserObservation>(
      'work/browser/observe?target=' + encodeURIComponent(target), undefined, undefined, 60000
    );
    if (!current()) return;
    if (page.targetId !== target || !page.id || page.id === previous?.id)
      throw Error('Refresh the tabs and inspect the page again.');
    setObservation(page);
    clearConfirmation();
    if (page.url !== previous?.url) setQuery('');
  }
  const observe = (target: string) =>
    run(current => capture(current, target, target === observation?.targetId ? observation : undefined));

  function release(command: TabRequest) {
    if (!sameRequest(key, command)) throw Error(changed);
    if (!saveLocal(key, null)) throw Error('Free browser storage to clear the kept request.');
    setPending(undefined);
    setDismissing(false);
  }

  function accept(command: TabRequest, response: BrowserActionResult) {
    if (response.id !== command.requestId ||
        (response.state === 'completed' && (typeof response.targetId !== 'string' || !response.targetId.trim())) ||
        (response.targetId !== undefined && 'targetId' in command.input && command.input.targetId !== response.targetId) ||
        !['running', 'completed', 'failed', 'unknown'].includes(response.state))
      throw Error('Check the original browser request to confirm its result.');
    if (!sameRequest(key, command)) throw Error(changed);
    setResult(response);
    const { input } = command;
    if (response.state === 'completed' && input.action === 'open')
      setUrl(value => value === input.url ? '' : value);
    if (response.state === 'completed' || response.state === 'failed') release(command);
  }

  // Looking up a receipt must never send a missing action for the first time.
  const check = (command: TabRequest, dismiss = false) => run(current =>
    withLocalLock(key, changed, async () => {
      if (!current()) return;
      if (!sameRequest(key, command)) throw Error(changed);
      if (dismiss) {
        release(command);
        setResult(undefined);
        return;
      }
      if (command.epoch !== epoch || !command.requestId ||
          !['open', 'close', 'scroll'].includes(command.input?.action))
        throw Error('This request could not be verified. Nothing was sent.');
      const receipt = await request<BrowserActionResult>('work/browser/result', command);
      if (current()) accept(command, receipt);
    }));

  const act = (input: TabAction) =>
    run(current => withLocalLock(key, changed, async () => {
      if (!current() || pending || !state?.enabled || !state.available || readError) return;
      if (input.action === 'open' && !validBrowserUrl(input.url))
        throw Error('Use HTTP or HTTPS without credentials (up to 4,000 characters).');
      if ('targetId' in input && (!input.targetId || input.targetId.length > 200 ||
          !state.tabs.some(item => item.id === input.targetId)))
        throw Error('Refresh the browser tabs and try again.');
      const scroll = input.action === 'scroll' ? input : undefined;
      if (scroll && (!canScroll || !observation || expired(observation) ||
          scroll.observationId !== observation.id || scroll.targetId !== tab?.id ||
          scroll.ref !== selectedRef || !options.some(([ref]) => ref === scroll.ref))) return;

      const command = { requestId: crypto.randomUUID(), epoch, input };
      if (!sameRequest(key)) throw Error(changed);
      if (!saveLocal(key, command) || !sameRequest(key, command))
        throw Error('Free browser storage before continuing.');
      setPending(command);
      setResult(undefined);
      if (scroll) invalidate(scroll.observationId);
      let response: BrowserActionResult;
      try {
        response = await request<BrowserActionResult>('work/browser/action', command, undefined, 40000);
      } catch (error) {
        if (current() && workRequestRejected(error)) release(command);
        throw error;
      }
      if (!current()) return;
      accept(command, response);
      if (response.state === 'completed') {
        if (input.action === 'close' && input.targetId === observation?.targetId) resetPage();
        if (scroll && response.targetId === scroll.targetId && observation?.id === scroll.observationId) {
          await capture(current, scroll.targetId, observation);
          if (current()) setResult(undefined);
        }
      }
      if (current()) await refresh();
    }));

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
  const stale = unavailable || moved || used;
  const canScroll = active && state?.enabled && !stale && !pending && !busy;
  const excerpt = quote && draftId && canScroll && observation && selectedRef
    ? browserQuote(observation.url, options.find(([ref]) => ref === selectedRef)?.[1]) : undefined;
  useEffect(() => {
    if (!excerpt || quoting?.draft !== draftId || quoting?.text !== excerpt) setQuoting(undefined);
  }, [excerpt, draftId, quoting]);
  const screenshot = !stale && observation?.image &&
    'data:' + observation.image.mimeType + ';base64,' + observation.image.data;
  const ready = state?.available && !readError;
  const status = readError ? 'Unavailable' : !state ? 'Checking…' : !ready ? 'Unavailable'
    : !state.enabled ? 'Off' : state.running ? 'Connected' : 'Ready';
  const count = state?.tabs.length ?? 0;
  return (
    <section className="host-browser-panel">
      <div className="browser-tools">
        <span role="status" data-ready={ready && state?.enabled || undefined}>
          <Device size={17} />{busy ? 'Working…' : status}
        </span>
        {state?.enabled && (
          <button type="button" className="text-button" disabled={busy}
            aria-label="Turn browser off" onClick={() => void enable(false)}>Turn off</button>
        )}
        <button type="button" className="icon-button" aria-label="Refresh" title="Refresh"
          disabled={busy} onClick={() => void refresh()}><RefreshCw size={18}/></button>
      </div>
      {(readError || (state && !state.available)) && (
        <p role="alert" className="field-error">{readError || state?.message}</p>
      )}
      {state && !state.enabled && (
        <div className="browser-start">
          <Device size={32}/>
          <h3>Browse with Nova</h3>
          <p>Open and inspect websites on the workspace host. Your personal tabs stay separate.</p>
          <button type="button" className="primary" disabled={busy || !ready}
            onClick={() => void enable(true)}>Enable host browser</button>
        </div>
      )}
      {pending && !busy && (
        <section className="browser-pending">
          <p>{dismissing
            ? 'This clears the reminder. The original action may still finish.'
            : 'Check the saved result without repeating the action.'}</p>
          {dismissing ? <>
            <button type="button" onClick={() => setDismissing(false)}>Keep</button>
            <button type="button" onClick={() => void check(pending, true)}>Clear reminder</button>
          </> : <>
            <button type="button" onClick={() => void check(pending)}>Check original request</button>
            {(error || result?.state !== 'running') && (
              <button type="button" className="text-button" onClick={() => setDismissing(true)}>Dismiss</button>
            )}
          </>}
        </section>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
      {result && <p role="status" className="metadata">{result.message}</p>}
      {state?.enabled && ready && (
        <>
          <form className="browser-address" onSubmit={e => {
            e.preventDefault();
            if (!pending) void act({ action: 'open', url });
          }}>
            <input type="url" required aria-label="Website address" placeholder="https://example.com"
              autoComplete="off" spellCheck={false} value={url} onChange={e => setUrl(e.target.value)} />
            <button className="primary" aria-label="Open page" disabled={busy || !!pending || !url.trim()}>Open</button>
          </form>
          {count ? (
            <div className="browser-list">
              <h3>{count} open {count === 1 ? 'tab' : 'tabs'}</h3>
              <div className="browser-tabs">
                {state.tabs.map(item => (
                  <div className="browser-tab-row" key={item.id}>
                    <button type="button" title={item.url} aria-current={item === tab && !stale}
                      disabled={busy} onClick={() => void observe(item.id)}>
                      <strong>{item.title || 'Untitled page'}</strong>
                      <small dir="ltr">{item.url}</small>
                    </button>
                    <button type="button" className="icon-button" aria-label={'Close ' + (item.title || 'page')}
                      disabled={busy || !!pending} onClick={() => void act({ action: 'close', targetId: item.id })}>
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : <p className="metadata">Open a page here or ask Nova to browse a website.</p>}
        </>
      )}
      {observation && state?.enabled && (
        <div className="browser-observation">
          <div className="section-heading">
            <strong ref={heading} tabIndex={-1}>{(!moved && tab?.title) || 'Page snapshot'}</strong>
            <button type="button" className="text-button" disabled={busy || unavailable}
              onClick={() => void observe(observation.targetId)}>Observe again</button>
          </div>
          {stale ? (
            <p role="status" className="notice">
              {unavailable ? 'Previous snapshot. The tab is unavailable.'
                : moved ? 'This tab has moved. Observe again to replace the previous page.'
                : 'Previous snapshot. Observe again for current page controls.'}
            </p>
          ) : (
            <p className="metadata browser-location" title={observation.url}>
              Captured {new Date(observation.at).toLocaleTimeString()} · {observation.url}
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
          {screenshot && active && enlarged === observation.id && (
            <Dialog title="Captured screenshot" close={() => setEnlarged(undefined)}>
              <p className="metadata">
                {new Date(observation.at).toLocaleString()} · {observation.url}
              </p>
              <div className="browser-full-size" role="region" aria-label="Full-size screenshot" tabIndex={0}>
                <img alt="Observed page in the host browser" src={screenshot} />
              </div>
            </Dialog>
          )}
          <details hidden={stale}>
            <summary>Find on page</summary>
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
            <div className="browser-count">
              <span role="status">{matches.length} of {lines.length} lines</span>
              <button type="button" className="text-button" aria-pressed={references}
                onClick={() => setReferences(value => !value)}>References</button>
            </div>
            {options.length > 0 && !stale && (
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
                      {readableBrowserLine(line).slice(0, 120)} · {ref}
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
                {excerpt && draftId && (
                  <button type="button" aria-haspopup="dialog"
                    onClick={() => !expired(observation) && setQuoting({ draft: draftId, text: excerpt })}>
                    Quote in draft
                  </button>
                )}
                {quote && excerpt && quoting && quoting.draft === draftId && quoting.text === excerpt && (
                  <Dialog title="Quote in draft" size="choice" close={() => setQuoting(undefined)}>
                    <blockquote className="browser-excerpt">{excerpt}</blockquote>
                    <p className="metadata">{excerpt.length > draftRoom
                      ? 'Shorten your draft to make room for this quote.'
                      : 'Only this text will be added. Review your draft before sending.'}</p>
                    <div className="button-row">
                      <button type="button" onClick={() => setQuoting(undefined)}>Cancel</button>
                      <button type="button" className="primary" disabled={excerpt.length > draftRoom} onClick={() => {
                        if (excerpt.length > draftRoom) return;
                        setQuoting(undefined);
                        if (!expired(observation)) quote(excerpt);
                      }}>Add to draft</button>
                    </div>
                  </Dialog>
                )}
              </div>
            )}
            <pre tabIndex={0} data-readable={!references || undefined}>
              {(references ? matches : matches.map(line => {
                const text = readableBrowserLine(line);
                return term && !text.toLowerCase().includes(term) ? line : text;
              })).join('\n')}
            </pre>
          </details>
        </div>
      )}
    </section>
  );
}
