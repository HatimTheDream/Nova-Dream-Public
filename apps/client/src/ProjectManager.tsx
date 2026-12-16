import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Attachment, Snapshot } from '../../../packages/domain/contracts';
import type { Conversation } from '../../../packages/domain/assistant';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import { projectIsDeleted } from '../../../packages/domain/project-organization';
import { ProjectEditor } from './ProjectEditor';
import { TeamChartNavigation } from './TeamChartNavigation';
import { ProjectGuide } from './TaskGuide';
import { ProjectOrganizationDialog } from './ProjectOrganizationDialog';
import { mayLeaveRecordDrafts } from './record-draft-navigation';
import { retainedWindowId } from './useWorkspace';
import { keepProjectManager, readProjectManager, requestProjectManager, type ProjectManagerOwner, type ProjectManagerRequest, type ProjectManagerSelection } from './project-manager-view';
import { ArrowLeft, ArrowRight, Folder, MessageSquare, Plus, Search, Trash2, X } from './icons';
import { usePlanningClock } from './usePlanningClock';
import { projectCounts, projectDirectory } from './project-directory';
import { Empty } from './ui';
import './project-manager.css';
import { sourceFileRows } from './source-file-rows';

type Props = {
  snapshot: Snapshot; conversations: Conversation[]; draftId: string; conversationId: string | null;
  space: 'chat' | 'work'; request?: ProjectManagerRequest; openFile?: (file: Attachment, projectId: string) => void; refresh: () => Promise<void>; close: () => void;
};
function ProjectRows({snapshot, conversations, conversationId, results, open, deleted}: Pick<Props,'snapshot'|'conversations'|'conversationId'> & {
  results: Snapshot['projects']; open(id: string): void; deleted: boolean;
}) {
  const now = usePlanningClock();
  const counts = useMemo(() => projectCounts(snapshot, conversations, now), [snapshot, conversations, now]);
  const current = conversations.find(c => c.id === conversationId)?.projectId;
  return <div className="project-manager-list">{results.map(({ id, value }) => {
    const work = assistantSpace(value) === 'work', active = current === id;
    const Icon = deleted ? Trash2 : work ? Folder : MessageSquare;
    const count = counts.get(id);
    return <button className="project-manager-card preserve-case" key={id} data-project-row={id}
      data-kind={deleted ? 'deleted' : work ? 'work' : 'chat'} data-linked={active || undefined}
      onClick={() => open(id)}>
      <span className="project-symbol"><Icon size={20}/></span>
      <span className="project-row-copy"><strong><bdi>{value.name}</bdi></strong>
        {value.purpose && <span className="project-purpose"><bdi>{value.purpose}</bdi></span>}
        <small>{active ? <b>{work ? 'This Work' : 'This Chat'}</b> : work ? 'Work' : 'Chat'}
          {!!count?.tasks && ` · ${count.tasks} Open Task${count.tasks === 1 ? '' : 's'}`}
          {!!count?.conversations && ` · ${count.conversations} Conversation${count.conversations === 1 ? '' : 's'}`}
        </small>
      </span><ArrowRight size={16}/>
    </button>;
  })}</div>;
}

export function ProjectManager({ snapshot, conversations, draftId, conversationId, space, request, openFile, refresh, close }: Props) {
  const scope = { epoch: snapshot.epoch, deviceId: snapshot.deviceId, windowId: retainedWindowId, draftId, conversationId, space };
  const signature = JSON.stringify(scope);
  const read = (applyRequest = true) => {
    try {
      const original = readProjectManager(scope);
      return { owner: applyRequest && request ? requestProjectManager(original, request) : original, error: '', signature };
    } catch (error) { return { owner: undefined, error: error instanceof Error ? error.message : 'The Projects view could not be read.', signature }; }
  };
  const [state, setState] = useState(read);
  const current = useRef(state); current.current = state;
  // A retained editor may finish saving after a different conversation renders.
  const activeScope = useRef(signature); activeScope.current = signature;
  const mounted = useRef(true);
  const editorSpaces = useRef(new Map<string, 'chat' | 'work'>());
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const manager = useRef<HTMLDivElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const restore = useRef<{ row: string } | 'create' | 'heading' | null>(null);
  useLayoutEffect(() => {
    const destination = restore.current;
    if (!destination || !manager.current) return;
    restore.current = null;
    const node = destination === 'create' ? create.current
      : destination === 'heading' ? manager.current.querySelector<HTMLElement>('.project-title')
      : Array.from(manager.current.querySelectorAll<HTMLButtonElement>('[data-project-row]'))
        .find(button => button.dataset.projectRow === destination.row) ?? search.current;
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: 'nearest' });
  }, [state.owner]);
  const clearQuery = () => { setQuery(''); search.current?.focus(); };
  const [organizing, setOrganizing] = useState<string>();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const owns = (original: ProjectManagerOwner) => mounted.current && activeScope.current === signature && current.current.signature === signature && current.current.owner === original;
  const move = (selected: ProjectManagerSelection, filter = state.owner?.view.filter ?? 'all', savedOwner?: ProjectManagerOwner) => {
    const original = savedOwner ?? current.current.owner;
    if (!original || !owns(original) || !savedOwner && !mayLeaveRecordDrafts()) return false;
    try {
      const next = { ...state, owner: keepProjectManager(original, { selected, filter }), error: '' };
      current.current = next; setState(next); setError(''); return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'The Projects view could not be kept.'); return false; }
  };
  useEffect(() => {
    const original = current.current.owner;
    if (!request || !original || original.view.requestId === request.requestId || !owns(original)) return;
    if (!mayLeaveRecordDrafts()) { setError('Keep the current Project writing before opening another view.'); return; }
    try {
      const next = { ...current.current, owner: requestProjectManager(original, request) };
      current.current = next; setState(next); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'The requested Projects view could not be kept.'); }
  }, [request?.requestId, signature]);
  const leave = () => { if (mayLeaveRecordDrafts()) close(); };
  if (state.signature !== signature) return <Empty title="The Original Projects View Is Kept">Return to the original conversation to reopen it.</Empty>;
  if (!state.owner) return <div className="project-manager"><p role="alert">{state.error}</p><div className="button-row"><button onClick={close}>Back To Conversation</button><button onClick={() => setState(read())}>Try Opening Again</button></div></div>;
  const owner = state.owner, { filter, selected } = owner.view;
  const project = selected.kind === 'project' ? snapshot.projects.find(p => p.id === selected.id) : undefined;
  const deleted = !!project && projectIsDeleted(snapshot, project.id);
  if (project && (selected.kind !== 'project' || selected.tab !== 'settings' || !editorSpaces.current.has(project.id))) editorSpaces.current.set(project.id, assistantSpace(project.value));
  const { size, results } = selected.kind === 'list' ? projectDirectory(snapshot, filter, query) : { size: 0, results: [] };
  const openProject = (id: string) => {
    if (move({ kind: 'project', id, tab: 'overview' })) restore.current = 'heading';
  };
  const heading = selected.kind === 'create' ? `New ${selected.space === 'chat' ? 'Chat' : 'Work'} Project` : project?.value.name ?? 'Projects';
  const backToList = (savedOwner?: ProjectManagerOwner) => {
    const left = move({ kind: 'list' }, filter, savedOwner);
    if (left) restore.current = selected.kind === 'project' ? { row: selected.id } : 'create';
    return left;
  };
  const saved = (id?: string) => {
    if (id && owns(owner) && move({ kind: 'project', id, tab: 'overview' }, filter, owner)) restore.current = 'heading';
  };
  return <div className="project-manager" ref={manager}>
    <div className="project-manager-toolbar">
      <button className="text-button project-return" onClick={leave}><ArrowLeft size={17}/>Back To Conversation</button>
      {selected.kind !== 'list' && <button onClick={() => backToList()}><ArrowLeft size={16}/>All Projects</button>}
    </div>
    {selected.kind === 'list' ? <div className="project-search-row">
      <h3 className="sr-only">Projects</h3>
      <div className="project-search">
        <Search size={18}/>
        <input ref={search} type="text" autoComplete="off" enterKeyHint="search" placeholder="Find projects"
          aria-label="Find projects by name or purpose" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); clearQuery(); }
            if (event.key === 'Enter' && results.length) {
              event.preventDefault();
              if (results.length === 1) openProject(results[0].id);
              else manager.current?.querySelector<HTMLButtonElement>('[data-project-row]')?.focus();
            }
          }}/>
        {query && <button type="button" aria-label="Clear project search" onClick={clearQuery}><X size={17}/></button>}
      </div>
      <button ref={create} className="primary" onClick={() => move({ kind: 'create', space: filter === 'work' || filter === 'chat' ? filter : space, stage: 'details' })}>
        <Plus size={17}/><span>New Project</span>
      </button>
    </div> : <h3 className="project-title" tabIndex={-1}>{heading}</h3>}
    {error && <div role="alert" className="field-error"><p>{error}</p><button onClick={() => { if (!mayLeaveRecordDrafts()) return; const next = read(false); current.current = next; setState(next); setError(''); }}>Reopen Kept View</button></div>}
    {selected.kind === 'list' ? <>
      <div className="project-manager-tabs" role="group" aria-label="Filter Projects">{(['all', 'chat', 'work', 'deleted'] as const).map(value => <button key={value} aria-pressed={filter === value} onClick={() => move({ kind: 'list' }, value)}>{({ all: 'All', chat: 'Chat', work: 'Work', deleted: 'Deleted' })[value]}</button>)}</div>
      <span role="status" className={query.trim() && results.length ? 'metadata' : 'sr-only'}>
        {query.trim() ? `${results.length} of ${size} project${size === 1 ? '' : 's'}` : `${size} project${size === 1 ? '' : 's'}`}
      </span>
      {!results.length ? <div className="project-empty">{size ? <>
        <h4>No Matching Projects</h4><p>Try a different name or purpose, or change the filter.</p>
        <button type="button" onClick={clearQuery}>Clear Search</button>
      </> : filter === 'deleted' ? <><h4>No Deleted Projects</h4><p>Projects you move here can be restored.</p></>
        : <><h4>{filter === 'work' ? 'No Work Projects' : filter === 'chat' ? 'No Chat Projects' : 'Your First Project'}</h4>
          <p>{filter === 'work' ? 'Choose New Project to connect a workspace and keep related work together.'
            : 'Choose New Project to keep conversations, instructions and source files together.'}</p></>}</div>
        : <ProjectRows snapshot={snapshot} conversations={conversations} conversationId={conversationId}
            results={results} open={openProject} deleted={filter === 'deleted'}/>}
    </> : selected.kind === 'create' ? <>
      <div className="project-manager-tabs" role="group" aria-label="Project Kind">{(['chat', 'work'] as const).map(value => <button key={value} aria-pressed={selected.space === value} onClick={() => move({ kind: 'create', space: value, stage: 'details' })}>{value === 'chat' ? 'Chat' : 'Work'}</button>)}</div>
      <ProjectEditor key={`${signature}:new:${selected.space}`} embedded stage={selected.stage} setStage={stage => move({ ...selected, stage })} snapshot={snapshot} space={selected.space} close={() => backToList(owner)} saved={saved} refresh={refresh}/>
    </> : <>
      {deleted && <p className="notice">This Project Is In Deleted. Restore It To Make Changes.</p>}
      {project && <div className="project-manager-tabs" role="group" aria-label="Project Sections">{(['overview', 'sources', 'settings'] as const).map(tab => <button key={tab} disabled={deleted && tab === 'settings' && selected.tab !== 'settings'} aria-pressed={selected.tab === tab} onClick={() => move({ ...selected, tab })}>{tab === 'sources' ? assistantSpace(project.value) === 'work' ? 'Workspace' : 'Sources' : tab === 'overview' ? 'Overview' : 'Settings'}</button>)}</div>}
      {selected.tab === 'settings' ? <ProjectEditor key={`${signature}:${selected.id}`} embedded snapshot={snapshot} projectId={selected.id} space={editorSpaces.current.get(selected.id) ?? space} close={() => move({ ...selected, tab: 'overview' }, filter, owner)} saved={saved} refresh={refresh}/> : !project ? <Empty title="This Project Is Unavailable">Its saved reference and kept writing remain unchanged.</Empty> : selected.tab === 'sources' ? <section className="project-manager-details">
        {assistantSpace(project.value) === 'work' ? <><h4>Host Workspace</h4><p className="preserve-lines">{project.value.workspace?.folder || 'No Host Folder Saved'}</p><p className="metadata">This path belongs to Nova’s host. Opening this view does not prepare a checkout or start work.</p></> : <><h4>Saved Project Sources</h4><p className="metadata">These files apply to future messages. Earlier replies keep their captured versions.</p>{project.value.attachments?.length ? sourceFileRows(project.value.attachments, openFile ? file => openFile(file, project.id) : undefined, true) : <p>No Shared Files Yet</p>}</>}
        {!deleted && <button onClick={() => move({ ...selected, tab: 'settings' })}>Manage {assistantSpace(project.value) === 'work' ? 'Workspace' : 'Sources'}</button>}
      </section> : <section className="project-manager-details"><p className="metadata">{assistantSpace(project.value) === 'work' ? 'Work' : 'Chat'} Project · Saved Revision {project.revision}</p>
        {!deleted && <TeamChartNavigation.Consumer>{routes => <ProjectGuide projectId={project.id}
          snapshot={snapshot} open={routes?.openTask} add={routes?.addProjectTask}/>}</TeamChartNavigation.Consumer>}
        {project.value.purpose && <p className="preserve-lines">{project.value.purpose}</p>}{project.value.instructions && <><h4>Shared Instructions</h4><p className="preserve-lines">{project.value.instructions}</p></>}<p>{conversations.filter(c => c.projectId === project.id).length} Conversation{conversations.filter(c => c.projectId === project.id).length === 1 ? '' : 's'}</p><div className="button-row">
        {!deleted && <TeamChartNavigation.Consumer>{routes => routes && <button onClick={() => routes.open(project.id)}>Agent Hub</button>}</TeamChartNavigation.Consumer>}
        {!deleted && <button onClick={() => move({ ...selected, tab: 'settings' })}>Edit Project</button>}<button onClick={() => { if (mayLeaveRecordDrafts()) setOrganizing(project.id); }}>{deleted ? 'Restore Project' : 'Move To Deleted'}</button></div></section>}
    </>}
    {organizing && snapshot.projects.some(p => p.id === organizing) && <ProjectOrganizationDialog snapshot={snapshot} project={snapshot.projects.find(p => p.id === organizing)!} refresh={refresh} close={() => setOrganizing(undefined)}/>}
  </div>;
}
