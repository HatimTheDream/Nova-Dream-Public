import { useEffect, useMemo, useRef, useState } from 'react';
import { activeProjects, projectIsDeleted } from '../../../packages/domain/project-organization';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import type { Conversation } from '../../../packages/domain/assistant';
import type { Draft, Snapshot } from '../../../packages/domain/contracts';
import { matchingProjects, messageProject, validDestination, type ProjectChoice } from './project-choice';
import { Check, ChevronDown, Folder, Plus, Settings2 } from './icons';
import { projectLabels } from './ProjectOptions';
import { Dialog } from './ui';
import './conversation-project.css';

interface Props {
  snapshot: Snapshot;
  draft: Draft;
  conversation?: Conversation;
  blocked: boolean;
  choose: (id: string | null, revision?: number) => boolean;
  move: (id: string | null) => Promise<Conversation>;
  edit: (id: string) => void;
  create: () => void;
  open: boolean;
  setOpen: (state: boolean) => void;
}

const pageSize = 12;

function ProjectDialog(props: Props) {
  const { snapshot, draft, conversation, blocked, edit, create, choose, move, setOpen } = props;
  const { current, projectId } = messageProject(snapshot, draft, conversation);
  const space = assistantSpace(conversation ?? draft);
  const scope = JSON.stringify([snapshot.epoch, snapshot.deviceId, space, conversation?.id, conversation?.revision, projectId]);
  const initial = useRef(scope);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [target, setTarget] = useState<ProjectChoice>();
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const posting = useRef(false);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice && !saving) alert.current?.focus();
  }, [notice, saving]);
  const { projects, labels } = useMemo(() => {
    const projects = activeProjects(snapshot).filter(p => assistantSpace(p.value) === space);
    const index = projects.findIndex(p => p.id === projectId);
    if (index > 0) projects.unshift(...projects.splice(index, 1));
    return { projects, labels: projectLabels(projects, space) };
  }, [snapshot.projects, snapshot.projectOrganization, space, projectId]);
  const matches = matchingProjects(projects, query);
  const selected = target === undefined ? projectId : target?.id ?? null;
  const destination = target && projects.find(p => p.id === target.id);
  const outdated = initial.current !== scope || target !== undefined && !validDestination(snapshot, space, target);
  const locked = blocked || saving || outdated;
  const close = () => setOpen(false);
  const pick = (choice: ProjectChoice) => {
    if (locked) return;
    if (conversation) {
      setTarget(choice);
      setNotice('');
    } else if (choose(choice?.id ?? null, choice?.revision)) close();
    else setNotice('This choice changed. Reopen the project list to try again.');
  };
  const apply = async () => {
    if (!conversation || locked || posting.current || target === undefined || selected === projectId) return;
    posting.current = true;
    setSaving(true);
    setNotice('');
    try {
      const result = await move(selected);
      if (result.id === conversation.id && !result.pendingSettings && result.projectId === selected) close();
      else setNotice('The move is not confirmed yet. Check the conversation before trying again.');
    } catch (error) {
      const interrupted = error instanceof TypeError || error instanceof DOMException;
      setNotice(interrupted || !(error instanceof Error)
        ? 'Move unconfirmed. Check your connection and retry the same move.'
        : error.message);
    } finally {
      posting.current = false;
      setSaving(false);
    }
  };
  const warning = notice || (saving ? '' : outdated ? 'The project or chat changed. Reopen this list to continue.'
    : blocked ? 'Project changes are paused. Check the draft and any pending requests.' : '');
  return <Dialog title={conversation ? 'Move chat' : 'Choose project'} size="choice" close={close}>
    <div className="project-picker">
      {conversation && <p className="project-move-title" dir="auto">{conversation.title}</p>}
      {(projects.length >= 5 || query) && <input type="search" aria-label="Find a project"
        placeholder="Find a project" value={query} onChange={event => {
          setQuery(event.target.value);
          setLimit(pageSize);
          setTarget(undefined);
          setNotice('');
        }}/>}
      <div className="project-choices" role="group" aria-label={space === 'work' ? 'Work projects' : 'Chat projects'}>
        {!query.trim() && <button type="button" disabled={locked} aria-pressed={!selected} onClick={() => pick(null)}>
          <span className="project-glyph"><Folder size={18}/></span>
          <span>No project</span>{!selected && <Check size={18}/>}
        </button>}
        {matches.slice(0, limit).map(({ id, revision, value }) => {
          const files = value.attachments?.length ?? 0;
          const context = [value.instructions?.trim() && 'Instructions', files && (files === 1 ? '1 file' : files + ' files'),
            value.workspace && (value.workspace.environment === 'local' ? 'Local folder' : 'Worktree')].filter(Boolean).join(' · ');
          return <button type="button" key={id} disabled={locked} aria-pressed={id === selected}
            onClick={() => pick({ id, revision })}>
            <span className="project-glyph"><Folder size={18}/></span>
            <span><bdi>{value.name}{labels.get(id)?.suffix}</bdi>
              {!!value.purpose?.trim() && <small dir="auto">{value.purpose}</small>}
              {context && <small>{context}</small>}
            </span>
            {id === selected && <Check size={18}/>}
          </button>;
        })}
        {!matches.length && <p className="metadata" role="status">{query.trim() ? 'No matching projects.' : 'No saved projects in this space yet.'}</p>}
        {matches.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>Show more</button>}
      </div>
      {conversation && target !== undefined && selected !== projectId && !warning &&
        <p role="status" className="project-destination">
          {destination ? <>Move to <strong dir="auto">{labels.get(destination.id)?.label}{labels.get(destination.id)?.suffix}</strong>?</> : 'Keep this chat without a project?'}
        </p>}
      {warning && <p ref={alert} tabIndex={-1} role="alert" className="field-error">{warning}</p>}
      <div className="project-picker-footer">
        {current && !outdated && (!conversation || selected === projectId) && <button type="button" disabled={saving} onClick={() => { close(); edit(current.id); }}>
          <Settings2 size={17}/>Project settings
        </button>}
        {conversation ? <button type="button" className="primary" disabled={locked || selected === projectId}
          onClick={() => void apply()}>{saving ? 'Moving…' : selected ? 'Move chat' : 'Remove from project'}</button>
          : <button type="button" disabled={locked} onClick={() => { close(); create(); }}>
            <Plus size={17}/>New project
          </button>}
      </div>
    </div>
  </Dialog>;
}

export function ConversationProjectControl(props: Props) {
  const { snapshot, draft, conversation, edit, open, setOpen } = props;
  const { projectId, current } = messageProject(snapshot, draft, conversation);
  const bound = !!conversation && assistantSpace(conversation) === 'work';
  if (bound && !projectId) return null;
  const deleted = projectIsDeleted(snapshot, projectId);
  const label = current ? current.value.name + (deleted ? ' · Deleted' : '') :
    projectId ? 'Project unavailable' : 'Choose project';
  return <>
    <div className="conversation-project-control">
      <button type="button" className="project-button" aria-haspopup="dialog" data-selected={!!projectId}
        aria-label={projectId ? 'Project: ' + label : label} title={label} disabled={bound && !current}
        onClick={() => bound && current ? edit(current.id) : setOpen(true)}>
        <Folder size={16}/><span dir="auto">{label}</span><ChevronDown size={14}/>
      </button>
    </div>
    {open && !bound && <ProjectDialog {...props}/>}
  </>;
}
