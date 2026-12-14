import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { HomeLibraryState } from '../../../packages/domain/home-library';
import { readHomeLibraryState } from '../../../packages/domain/home-library-view';
import { request, saveLocal } from './api';
import { readNavigationLocal } from './navigation-storage';
import { retainedWindowId } from './useWorkspace';
import { ArrowLeft, Filter, Search, X } from './icons';
import { Dialog } from './ui';
import { useMediaQuery } from './assistant-rail-state';
import { routineGroups, routinePage } from './routine-results';
import { defaultSearchFilters, resultExcerpt, searchKinds, searchLabels, searchMatches, searchProjection, searchResultKey,
  sameSearchTarget, SearchNavigation, type LocalSearchDraft, type SearchFilters, type SearchOrigin, type SearchResult, type SearchTarget, type SearchView } from './search-workspace';
import './global-search.css';

export function useGlobalSearch(snapshot: Snapshot) {
  const [navigation] = useState(() => new SearchNavigation({ epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId }, { read: readNavigationLocal, write: saveLocal }));
  const [, render] = useState(0);
  const [shown, setShown] = useState(!!navigation.view?.open), [notice, setNotice] = useState('');
  const [library, setLibrary] = useState<HomeLibraryState>(), [libraryStatus, setLibraryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadKey, setLoadKey] = useState(0);
  const [localDraft, setLocalDraft] = useState<LocalSearchDraft>();
  const localDraftRef = useRef(localDraft); localDraftRef.current = localDraft;
  const changed = () => render(value => value + 1);
  const run = (action: () => boolean) => { const result = action(); changed(); return result; };
  const begin = (origin: SearchOrigin) => {
    if (!run(() => navigation.begin(origin))) return false;
    setNotice(''); setShown(true); return true;
  };
  const publishDraft = useCallback((owner: string, value?: LocalSearchDraft) => {
    if (value || localDraftRef.current?.token === owner) setLocalDraft(value);
  }, []);
  const view = navigation.view;
  useEffect(() => {
    if (!view?.open) {
      // The search view owns this extra copy. Keep local editor ownership independent.
      setLibrary(undefined);
      setLibraryStatus('loading');
      return;
    }
    let current = true;
    const abort = new AbortController(); setLibraryStatus('loading');
    request<unknown>('home/library', undefined, abort.signal).then(value => {
      if (!current || abort.signal.aborted) return;
      const state = readHomeLibraryState(value);
      if (!state || state.epoch !== snapshot.epoch) throw new Error('The Library response could not be verified.');
      setLibrary(state); setLibraryStatus('ready');
    }).catch(() => { if (current && !abort.signal.aborted) setLibraryStatus('error'); });
    return () => { current = false; abort.abort(); };
  }, [view?.open, view?.token, snapshot.epoch, snapshot.deviceId, loadKey]);
  const rows = useMemo(() => view?.open ? searchProjection(snapshot, library, localDraft) : [],
    [view?.open, snapshot, library, localDraft]);
  return {
    navigation, view, shown, setShown, notice, setNotice, begin, changed,
    error: navigation.error, rows, library, libraryStatus,
    retryLibrary: () => setLoadKey(value => value + 1),
    update: (patch: Parameters<SearchNavigation['update']>[0], token?: string) => run(() => navigation.update(patch, token)),
    retain: () => run(() => navigation.view ? navigation.update({}, navigation.view.token) : false),
    close: () => run(() => navigation.view ? navigation.close(navigation.view.token) : false),
    publishDraft,
  };
}
export type GlobalSearchController = ReturnType<typeof useGlobalSearch>;

export function SearchWorkspace({ search, snapshot, open, close, queryIn }: {
  search: GlobalSearchController; snapshot: Snapshot; open(target: SearchTarget): void; close(): void;
  queryIn(destination: 'assistant' | 'inbox'): void;
}) {
  const view = search.view!;
  const [filters, setFilters] = useState<SearchFilters>(), [coverage, setCoverage] = useState(false);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), filterTrigger = useRef<HTMLButtonElement>(null);
  const previewBack = useRef<HTMLButtonElement>(null), resultButtons = useRef(new Map<string, HTMLButtonElement>());
  const narrow = useMediaQuery('(max-width: 1150px)');
  const previous = useRef<{ token: string; shown: boolean; detail: boolean; narrow: boolean } | undefined>(undefined);
  const originResult = useRef<string | undefined>(undefined);
  const matches = useMemo(() => searchMatches(search.rows, view.query, view.filters), [search.rows, view.query, view.filters]);
  const groups = useMemo(() => routineGroups(matches, snapshot), [matches, snapshot]);
  const selected = view.selected && search.rows.find(row => searchResultKey(row.target) === searchResultKey(view.selected!));
  const changedSource = !!selected && !!view.selected && !sameSearchTarget(selected.target, view.selected);
  const librarySelection = !!view.selected && ['collection', 'note', 'link'].includes(view.selected.kind);
  const ready = !librarySelection || search.libraryStatus === 'ready';
  useLayoutEffect(() => {
    if (list.current && (!narrow || !view.detail)) list.current.scrollTop = view.scroll;
  }, [view.token, search.shown, narrow, view.detail]);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { token: view.token, shown: search.shown, detail: view.detail, narrow };
    if (!search.shown || filters || coverage) return;
    const opened = !before || before.token !== view.token || !before.shown;
    const focusResult = () => {
      const key = originResult.current ?? (view.selected && searchResultKey(view.selected));
      const button = key ? resultButtons.current.get(key) : undefined;
      const group = button?.closest?.('details');
      if (group) group.open = true;
      (button ?? input.current)?.focus({ preventScroll: true });
      // A remount can collapse other series, making a saved pixel offset stale.
      button?.scrollIntoView?.({ block: 'nearest' });
    };
    if (opened) {
      originResult.current = view.selected && searchResultKey(view.selected);
      (narrow && view.detail ? previewBack.current : input.current)?.focus({ preventScroll: true });
    } else if (narrow && view.detail && (!before.detail || !before.narrow)) {
      previewBack.current?.focus({ preventScroll: true });
    } else if (before.detail && !view.detail || before.narrow && !narrow && document.activeElement === previewBack.current) {
      focusResult();
    }
  }, [view.token, search.shown, view.detail, narrow]);
  const select = (row: SearchResult) => {
    if (search.update({ selected: row.target, detail: true, scroll: list.current?.scrollTop ?? view.scroll })) {
      originResult.current = searchResultKey(row.target);
    }
  };
  const backToResults = () => search.update({ detail: false });
  const apply = (patch: Partial<Pick<SearchView, 'query' | 'filters'>>) => {
    const stillPresent = selected && searchMatches([selected], patch.query ?? view.query, patch.filters ?? view.filters).length > 0;
    search.update({ ...patch, batch: 20, scroll: 0, ...(stillPresent ? {} : { selected: undefined, detail: false }) });
    list.current?.scrollTo({ top: 0 });
  };
  const activeFilters = Number(view.filters.type !== 'all') + Number(view.filters.project !== 'all') + Number(view.filters.status !== 'all') + Number(view.filters.sort !== 'match');
  const page = routinePage(groups, view.batch, (row, date) => <button key={searchResultKey(row.target)} ref={button => {
    const key = searchResultKey(row.target); if (button) resultButtons.current.set(key, button); else resultButtons.current.delete(key);
  }} className="global-search-result" aria-pressed={!!view.selected && searchResultKey(row.target) === searchResultKey(view.selected)} onClick={() => select(row)}>
    <span className="global-search-type">
      {date && `${date} · `}{row.location}
      {row.archived && ' · Archived'}
    </span>
    <strong>{row.title}</strong>
    <span className="global-search-excerpt">{resultExcerpt(row, view.query)}</span>
  </button>, selected);
  return <main className={`global-search${view.detail ? ' global-search-detail-open' : ''}`} aria-label="Search" onKeyDown={event => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || filters || coverage) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (view.detail) backToResults(); else close();
      return;
    }
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
        !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) || (narrow && view.detail)) return;
    const fromInput = event.target === input.current;
    if (!fromInput && (!list.current?.contains(event.target as Node) || event.key === 'Enter')) return;
    // Respect the displayed order of collapsed routine groups and paged results.
    const controls = Array.from(list.current?.querySelectorAll<HTMLElement>('button, summary') ?? [])
      .filter(control => control.getClientRects().length > 0);
    if (!controls.length) return;
    if (fromInput && event.key === 'Enter') {
      event.preventDefault();
      controls[0].click();
      if (!narrow || controls[0].tagName === 'SUMMARY') controls[0].focus();
      return;
    }
    const index = controls.indexOf(event.target as HTMLElement);
    const next = event.key === 'ArrowDown' ? controls[index + 1] : index > 0 ? controls[index - 1] : input.current;
    if (next && next !== event.target) {
      event.preventDefault();
      next.focus();
    }
  }}>
    <header className="global-search-heading"><div><h1>Saved Work</h1><p>Preview a result before opening the original.</p></div><button className="compact-action" onClick={close}><X size={18}/>Close Search</button></header>
    <div className="global-search-tools"><label className="global-search-input"><Search size={19}/><input ref={input} type="search" aria-label="Search saved work" placeholder="Search saved work…" aria-keyshortcuts="ArrowDown Enter" value={view.query} maxLength={4096} onChange={event => apply({ query: event.target.value })}/></label><button ref={filterTrigger} className="compact-action" onClick={() => setFilters({ ...view.filters })}><Filter size={17}/>Filters{activeFilters ? ` · ${activeFilters}` : ''}</button></div>
    <div className="global-search-summary"><span role="status">{matches.length} {matches.length === 1 ? 'Result' : 'Results'}{search.libraryStatus === 'loading' ? ' · Library loading' : search.libraryStatus === 'error' ? ' · Library unavailable' : ''}</span><button className="text-button" onClick={() => setCoverage(true)}>What Is Searched?</button></div>
    {search.libraryStatus === 'error' && <p className="global-search-notice" role="status">Saved workspace results are available. Library results could not be refreshed; their originals stay closed until verified.<button onClick={search.retryLibrary}>Retry Library</button></p>}
    {(search.notice || search.error) && <p className="field-error" role="alert">{search.notice || search.error}</p>}
    <div className="global-search-body">
      <div ref={list} className="global-search-list" role="region" aria-label="Search results" onScroll={event => {
        // Hiding the narrow list can emit a zero-scroll event. Keep its return position.
        if (!view.detail || !matchMedia('(max-width: 1150px)').matches) search.update({ scroll: event.currentTarget.scrollTop });
      }}>
        {!matches.length && <div className="global-search-empty"><h2>{view.query.trim() || activeFilters ? 'No matches' : 'No saved work yet'}</h2><p>{search.libraryStatus === 'ready' ? 'Try another phrase or adjust the filters.' : 'Library is a separate read and is not included in this count yet.'}</p></div>}
        {page.rows}
        {page.remaining > 0 && <button className="global-search-more" onClick={() => search.update({ batch: view.batch + 20 })}>Show More · {page.remaining} Remaining</button>}
      </div>
      <section className="global-search-preview" aria-label="Selected result">
        <button ref={previewBack} className="global-search-back compact-action" onClick={backToResults}><ArrowLeft size={18}/>Back To Results</button>
        {!view.selected ? <div className="global-search-empty"><h2>Choose a result</h2><p>Use the arrow keys to move through results and Enter to preview.</p></div> : !selected ? <div className="global-search-empty"><h2>This Original Is Unavailable.</h2><p>The exact saved reference is kept. It may have been removed or the current editor may have changed.</p></div> : <>
          <div className="global-search-type">{searchLabels[selected.target.kind]} · {selected.provenance === 'device' ? 'On This Device' : 'Host Saved'}</div><h2>{selected.title}</h2>
          {(page.date || selected.archived || selected.location !== searchLabels[selected.target.kind]) &&
            <p className="metadata">{page.date && `${page.date} · `}{selected.location}{selected.archived ? ' · Archived' : ''}</p>}
          {changedSource && <p role="status">The source changed since you selected it. Review the current version below before opening it.</p>}
          {!ready && <p role="status">Refresh Library before opening this original.</p>}
          <div className="global-search-text">{selected.text || 'No additional text.'}</div>
          <button className="primary compact-action" disabled={!ready} onClick={() => { if (!search.update({ selected: selected.target })) return; open(selected.target); }}>{changedSource ? 'Open Current Version' : 'Open Original'}</button>
        </>}
      </section>
    </div>
    <footer className="global-search-footer"><span>Looking for messages?</span><button className="compact-action" onClick={() => queryIn('assistant')}>Search In Assistant</button><button className="compact-action" onClick={() => queryIn('inbox')}>Search In Inbox</button></footer>
    {filters && <Dialog title="Search Filters" close={() => { setFilters(undefined); filterTrigger.current?.focus(); }}><form className="global-search-filter-dialog" onSubmit={event => { event.preventDefault(); apply({ filters }); setFilters(undefined); filterTrigger.current?.focus(); }}>
      <label>Type<select value={filters.type} onChange={e => setFilters({ ...filters, type: e.target.value as SearchFilters['type'] })}><option value="all">All Types</option>{searchKinds.map(kind => <option key={kind} value={kind}>{searchLabels[kind]}</option>)}</select></label>
      <label>Project<select value={filters.project} onChange={e => setFilters({ ...filters, project: e.target.value })}><option value="all">All Projects</option><option value="">Unfiled Or No Direct Project</option>{snapshot.projects.filter(item => !snapshot.projectOrganization?.find(row => row.projectId === item.id)?.deleted).map(item => <option key={item.id} value={item.id}>{item.value.name}</option>)}</select></label>
      <label>Status<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value as SearchFilters['status'] })}><option value="all">All Statuses</option><option value="active">Active</option><option value="archived">Archived</option><option value="completed">Completed Tasks</option></select></label>
      <label>Sort<select value={filters.sort} onChange={e => setFilters({ ...filters, sort: e.target.value as SearchFilters['sort'] })}><option value="match">Best Match</option><option value="recent">Recently Updated</option></select></label><p className="metadata">Best Match prioritizes matching titles, then saved update time. It does not use AI retrieval.</p><div className="dialog-footer"><button className="compact-action" type="button" onClick={() => setFilters({ ...defaultSearchFilters })}>Reset</button><button className="primary compact-action" type="submit">Apply Filters</button></div>
    </form></Dialog>}
    {coverage && <Dialog title="What Is Searched?" close={() => setCoverage(false)}><p>Saved Tasks, Projects, Contacts, Content, Agents, assignment plans, Profiles and host-saved Assistant drafts. Library includes saved collection titles, note text and link titles, notes and addresses; linked websites and attachments are not fetched.</p><p>On This Device includes only the current mounted Assistant writing. Other local writing and previous-window drafts remain in their original editors and Recover Writing, rather than this search.</p><p>Conversation messages and mail use their existing search tools. Opening those tools keeps the current account and writing; searching messages remains an explicit action.</p></Dialog>}
  </main>;
}
