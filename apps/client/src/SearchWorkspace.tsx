import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { HomeLibraryState } from '../../../packages/domain/home-library';
import { readHomeLibraryState } from '../../../packages/domain/home-library-view';
import { request, saveLocal } from './api';
import { readNavigationLocal } from './navigation-storage';
import { retainedWindowId } from './useWorkspace';
import { searchProjection, SearchNavigation, type LocalSearchDraft, type SearchOrigin, type SearchTarget } from './search-workspace';
import { lazy } from './preload-lazy';
import { ModuleLoading } from './ModuleLoading';
import { RenderingFallback } from './RenderingFallback';
import './global-search.css';

const SearchPanel = lazy(() => import('./SearchWorkspaceView').then(module => ({ default: module.SearchWorkspaceView })));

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

// Keep the navigation owner mounted while the optional results panel loads.
export type SearchWorkspaceProps = {
  search: GlobalSearchController; snapshot: Snapshot; open(target: SearchTarget): void; close(): void;
  queryIn(destination: 'assistant' | 'inbox'): void;
};
export function SearchWorkspace(props: SearchWorkspaceProps) {
  const placeholder = (failed: boolean) => <main className="global-search" aria-label="Search">
    <header className="global-search-heading">
      <h1>Saved Work</h1>
      <button type="button" className="compact-action" onClick={props.close}>Close Search</button>
    </header>
    <ModuleLoading module="Search" error={failed ? 'Close Search and try again. Your work is still open.' : undefined}/>
    {(props.search.notice || props.search.error) && <p role="alert">{props.search.notice || props.search.error}</p>}
  </main>;
  return <RenderingFallback fallback={placeholder(true)}>
    <Suspense fallback={placeholder(false)}><SearchPanel {...props}/></Suspense>
  </RenderingFallback>;
}
