import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { HomeSpaceProps } from './HomeSpace';
import { HomeLibrary, useHomeLibrary, type HomeSourceActions } from './HomeLibrary';
import { HomeIdeas } from './HomeIdeas';
import { LoadingRing } from './ModuleLoading';
import { retainedWindowId } from './useWorkspace';
import { HomeToday, type HomeTaskActions } from './HomeToday';
import { mayLeaveHomeDraft } from './home-draft-navigation';
import { readLocal, saveLocal } from './api';
import './home-library.css';
import { FileText, Folder, Sparkles, Sun } from './icons';
import { existingLibraryWorkDraft, keepLibraryWorkStart, type LibraryWorkStart } from './library-work-draft';
import type { LibraryTarget } from './home-library-navigation';

type View = 'today' | 'library' | 'ideas' | 'feed';
const viewIcons = { today: Sun, library: Folder, ideas: Sparkles, feed: FileText };
const views: View[] = ['today', 'library', 'ideas', 'feed'];
const NewsFeed=lazy(()=>import('./NewsFeed'));
type Props = Pick<HomeSpaceProps, 'snapshot' | 'open' | 'editTask'> & Omit<HomeSourceActions, 'onPrepareAssignment'> & {
 active?: boolean;
 openLibraryAssignment?: (id: string, attemptId?: string) => boolean;
 openDraft?: (id: string) => void;
 libraryTarget?: LibraryTarget; clearLibraryTarget?: () => void;
 taskActions?: HomeTaskActions;
};
export function Home(props: Props) {
 const key = `e3:home-view:${props.snapshot.deviceId}`, scope = `${props.snapshot.epoch}:${props.snapshot.deviceId}`;
 const restore = () => { const kept = readLocal<string>(key);return { scope, view: views.includes(kept as View) ? kept as View : 'today' as View }; };
 const [kept, setKept] = useState(restore), [error, setError] = useState(''), [newsLibraryTarget,setNewsLibraryTarget]=useState<LibraryTarget>();
 const view = kept.scope === scope ? kept.view : restore().view;
 const owner = useRef({ scope, mounted: true });owner.current.scope = scope;
 const controller = useHomeLibrary(props.snapshot), tabs = useRef(new Map<View, HTMLButtonElement>());
 useEffect(() => { owner.current.mounted = true;return () => { owner.current.mounted = false; }; }, [scope]);
 useEffect(() => { if (kept.scope !== scope) { setKept(restore());setError(''); } }, [scope, kept.scope]);
 const libraryTarget=props.libraryTarget??(newsLibraryTarget?.epoch===props.snapshot.epoch&&newsLibraryTarget.deviceId===props.snapshot.deviceId?newsLibraryTarget:undefined);
 const displayedView = libraryTarget && !libraryTarget.restore ? 'library' : view;
 const current = () => owner.current.mounted && owner.current.scope === scope;
 const select = (next: View) => {
  if (!current() || !mayLeaveHomeDraft()) return false;
  if (!saveLocal(key, next)) { setError('Free browser storage before changing Home views. Your current view and writing stay open.');return false; }
  props.clearLibraryTarget?.();setNewsLibraryTarget(undefined);setKept({ scope, view: next });setError('');return true;
 };
 const prepareAssignment = (input: LibraryWorkStart) => {
  if (!current() || !mayLeaveHomeDraft() || !props.openLibraryAssignment) return false;
  const existing = existingLibraryWorkDraft(props.snapshot, input);
  if (existing) return props.openLibraryAssignment(existing);
  const id = 'library-work:' + crypto.randomUUID();
  if (!keepLibraryWorkStart(props.snapshot, id, input)) {
   setError('The assignment draft could not be kept. Your Library selection is still open.');
   return false;
  }
  return props.openLibraryAssignment(id);
 };
 const leave = (next: () => void) => { if (current() && mayLeaveHomeDraft()) next(); };
 const handoff: HomeSourceActions['onAssistantHandoff'] = props.onAssistantHandoff ? async incoming => {
  if (!current() || !mayLeaveHomeDraft()) throw Error('Keep the current Home writing before opening Assistant.');
  await props.onAssistantHandoff!(incoming);
 } : undefined;
 return <main className="home-page home-quiet home-approved page-scroll" aria-label="Home" data-reorder-scroll>
  <nav className="home-view-tabs" role="tablist" aria-label="Home Views" onKeyDown={e => { const index = views.indexOf(displayedView), next = e.key === 'Home' ? views[0] : e.key === 'End' ? views.at(-1) : e.key === 'ArrowRight' ? views[(index + 1) % views.length] : e.key === 'ArrowLeft' ? views[(index + views.length - 1) % views.length] : null;if (next) { e.preventDefault();if (select(next)) tabs.current.get(next)?.focus(); } }}>{views.map(id => {
    const Icon = viewIcons[id];
    return <button className="compact-action" key={id} type="button" id={`home-tab-${id}`} role="tab" aria-selected={displayedView === id} aria-controls={`home-panel-${id}`} tabIndex={displayedView === id ? 0 : -1} ref={node => { if (node) tabs.current.set(id, node);else tabs.current.delete(id); }} onClick={() => select(id)}><Icon size={17}/>{id[0].toUpperCase() + id.slice(1)}</button>;
  })}</nav>
  {error && <p role="alert">{error}</p>}
  <div id="home-panel-today" role="tabpanel" aria-labelledby="home-tab-today" hidden={displayedView !== 'today'}><HomeToday routes={props.active !== false && displayedView === 'today' ? {
   inbox: prepare => leave(() => { prepare(); props.open('inbox'); }),
   calendar: prepare => leave(() => { prepare(); props.open('calendar'); }),
   draft: props.openDraft ? id => leave(() => props.openDraft!(id)) : undefined,
   assignment: props.openLibraryAssignment ? (id, attempt) => leave(() => props.openLibraryAssignment!(id, attempt)) : undefined,
  } : undefined} snapshot={props.snapshot} actions={props.taskActions} editTask={task => leave(() => props.editTask(task))} openTasks={() => leave(() => props.open('tasks'))}/></div>
  <div id="home-panel-library" role="tabpanel" aria-labelledby="home-tab-library" hidden={displayedView !== 'library'}><HomeLibrary libraryTarget={libraryTarget} snapshot={props.snapshot} controller={controller} onAssistantHandoff={handoff} onPrepareAssignment={props.openLibraryAssignment ? prepareAssignment : undefined} openResource={props.openResource ? reference => leave(() => props.openResource!(reference)) : undefined}/></div>
  <div id="home-panel-ideas" role="tabpanel" aria-labelledby="home-tab-ideas" hidden={displayedView !== 'ideas'}>{view === 'ideas' && <HomeIdeas snapshot={props.snapshot} controller={controller} onAssistantHandoff={handoff} openResource={props.openResource ? reference=>leave(()=>props.openResource!(reference)):undefined} {...{ openDraft: props.openDraft ? (id: string) => leave(() => props.openDraft!(id)) : undefined }}/>}</div>
  <div id="home-panel-feed" role="tabpanel" aria-labelledby="home-tab-feed" hidden={displayedView !== 'feed'}>{view === 'feed' && <Suspense fallback={<LoadingRing label="Loading Feed…"/>}><NewsFeed key={scope} snapshot={props.snapshot} library={controller} onAssistantHandoff={handoff} openLibrary={id=>{
   const collection=id&&controller.state?.collections.find(row=>row.id===id);
   if(select('library')&&collection)setNewsLibraryTarget({epoch:props.snapshot.epoch,deviceId:props.snapshot.deviceId,windowId:retainedWindowId,
    nonce:crypto.randomUUID(),target:{kind:'collection',id:collection.id,revision:collection.revision}});
  }}/></Suspense>}</div>
 </main>;
}
