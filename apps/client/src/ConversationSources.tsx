import type { AssistantOperation, Conversation } from '../../../packages/domain/assistant';
import type { Attachment, Draft, Snapshot } from '../../../packages/domain/contracts';
import type { MemoryState } from '../../../packages/domain/memory';
import { sourceFileRows } from './source-file-rows';
import { assistantAttachmentIssue } from '../../../packages/domain/assistant-attachments';
import { messageProject } from './project-choice';
import './conversation-context.css';

type Props = {
  operationId?: string;
  openFile?: (file: Attachment) => void;
  memory?: MemoryState;
  operations: AssistantOperation[];
  conversation?: Conversation;
  snapshot: Snapshot;
  draft: Draft;
  editProject: (id: string) => void;
};

export function ConversationSources({
  memory, operations, conversation, snapshot, draft, editProject, operationId, openFile,
}: Props) {
  const next = operationId === undefined;
  const captured = next ? undefined : operations.find(operation => operation.id === operationId);
  if (!next && !captured)
    return <p className="metadata" role="status">This reply’s captured sources are unavailable.</p>;

  // A previous reply must stay tied to its recorded context even after a project
  // move, an attachment replacement or a change to saved memories.
  const { projectId, current } = messageProject(snapshot, draft, conversation);
  const project = next ? current?.value : captured?.context.project;
  const projectSources = current?.value.attachments ?? [];
  const files = next
    ? [...new Map([...projectSources, ...draft.attachments].map(file => [file.id, file])).values()]
    : captured?.context.attachments ?? [];
  const projectFiles = next ? files.filter(file => projectSources.some(source => source.id === file.id)) : [];
  const draftFiles = next ? files.filter(file => !projectFiles.some(source => source.id === file.id)) : [];
  const issues = next ? files.filter(file => assistantAttachmentIssue(file)).length : 0;
  const memories = next
    ? memory?.entries.filter(entry => entry.projectId === null || entry.projectId === current?.id)
    : captured?.context.memory?.entries;
  const inherited = captured?.steerTarget
    ? operations.find(operation => operation.id === captured.steerTarget)?.context.attachments ?? [] : [];

  return <div className="conversation-sources">
    {project ? <section className="source-project">
      <h3 dir="auto">{project.name}</h3>
      {project.purpose && <p className="preserve-lines" dir="auto">{project.purpose}</p>}
      {project.instructions && <details>
        <summary>Instructions</summary>
        <p className="preserve-lines" dir="auto">{project.instructions}</p>
      </details>}
      {project.workspace && <details>
        <summary>Working folder</summary>
        <p>{'path' in project.workspace ? String(project.workspace.path ?? project.workspace.folder) : project.workspace.folder}</p>
        <p className="metadata">{project.workspace.environment === 'worktree' ? 'Separate Git worktree per task' : 'Local folder'}</p>
      </details>}
      {next && current ? <div className="source-project-actions">
        <span className="metadata">Project version {current.revision}</span>
        <button type="button" className="text-button" onClick={() => editProject(current.id)}>Project settings</button>
      </div> : <p className="metadata">
        Project version {captured?.context.project?.revision} when this {captured?.steerTarget ? 'direction' : 'reply'} was prepared.
        {' '}The saved context stays the same after edits. State is {captured?.state}.
      </p>}
    </section> : next && projectId
      ? <p className="field-error" role="alert">This project is unavailable. Choose another project before sending.</p>
      : <p className="metadata">No project selected.</p>}
    {!!memories?.length && <details>
      <summary>{memories.length} saved {memories.length === 1 ? 'memory' : 'memories'}</summary>
      {memories.map(entry => <p className="preserve-lines" dir="auto" key={entry.id}>{entry.text}</p>)}
      <p className="metadata">{next ? 'Manage saved memories from the conversation menu.' : 'The exact memories saved with this input.'}</p>
    </details>}
    {next ? <>
      <div className="source-count">
        <h3>Next message</h3>
        <span className="metadata">{files.length} of 10 files{issues ? ` · ${issues} need attention` : ''}</span>
      </div>
      {!!projectFiles.length && <section aria-label="Project sources">
        <h4>Project sources</h4>
        <p className="metadata">Files also attached to the draft count once.</p>
        {sourceFileRows(projectFiles, openFile, true)}
      </section>}
      {!!draftFiles.length && <section aria-label="Draft attachments">
        <h4>Draft attachments</h4>
        <p className="metadata">Included with this message only.</p>
        {sourceFileRows(draftFiles, openFile, true)}
      </section>}
    </> : <>
      <h3>{captured?.steerTarget ? 'Files added with this direction' : 'Captured files'}</h3>
      {sourceFileRows(files, openFile)}
    </>}
    {!files.length && <p className="metadata">{next ? 'Use + in the composer to attach a file.' : 'No files attached to this message.'}</p>}
    {next && files.length > 10 && <p className="field-error" role="alert">
      {files.length} files selected. Each message supports up to 10 files including project sources.
      Remove a draft attachment or update the project.
    </p>}
    {!!inherited.length && <>
      <h3>Original reply’s files</h3>
      <p className="metadata">The running reply already has these files. Steering leaves them in place.</p>
      {sourceFileRows(inherited, openFile)}
    </>}
    {!!projectFiles.length && <details>
      <summary>Project files in voice</summary>
      <p className="metadata">Voice can use project files through the managed Assistant’s file tools. Check availability in the call details.</p>
    </details>}
  </div>;
}
