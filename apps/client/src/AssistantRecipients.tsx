import { useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { useAssistantGroups } from './useAssistantGroups';
import { Dialog } from './ui';
import { Plus, Settings2, Users } from './icons';
import { assistantLead } from './assistant-people';
import { SquareLynx } from './nova/square-lynx/SquareLynx';

interface Props {
  snapshot: Snapshot;
  groups: ReturnType<typeof useAssistantGroups>;
  close: () => void;
  onAgent: (id: string, revision: number) => boolean;
  onGroup: (id: string) => boolean;
  create: () => boolean;
  manage?: () => boolean;
}

const pageSize = 12;

export function AssistantRecipients({ snapshot, groups, close, onAgent, onGroup, create, manage }: Props) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const { list, refresh } = groups;
  const lead = assistantLead(snapshot);
  const agents = (snapshot.records?.agent ?? []).filter(agent => !agent.value.archived)
    .sort((a, b) => Number(b.id === lead?.id) - Number(a.id === lead?.id));
  const chats = list.groups.filter(group => !group.archived && !group.trashed);
  const term = query.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(term);
  const people = agents.filter(({ id, value }) => matches(value.name) || matches(value.position || '') ||
    id === lead?.id && matches('Assistant Orchestrator'));
  const rooms = chats.filter(group => matches(group.title));
  const count = people.length + rooms.length;
  const choose = (action: () => boolean) => {
    close();
    action();
  };
  return <Dialog title="Agents & groups" size="choice" close={close}>
    <div className="recipient-list">
      {(query || agents.length + chats.length >= 5 || list.next) && <input type="search"
        placeholder="Find an agent or group" aria-label="Find an agent or group" value={query}
        onChange={event => { setQuery(event.target.value); setLimit(pageSize); }}/>}
      <div className="recipient-choices">
        {people.slice(0, limit).map(({ id, revision, value }) =>
          <button key={id} type="button" onClick={() => choose(() => onAgent(id, revision))}>
            <SquareLynx appearance={value.appearance} size="icon" accessibility={{ mode: 'decorative' }}/>
            <span>{value.name}<small>{id === lead?.id ? 'Your Assistant' : value.position || 'Saved agent'}</small></span>
          </button>)}
        {rooms.slice(0, Math.max(0, limit - people.length)).map(group =>
          <button key={group.id} type="button" onClick={() => choose(() => onGroup(group.id))}>
            <Users size={20}/><span>{group.title}<small>Group</small></span>
          </button>)}
        {!count && !list.busy && <p className="metadata" role="status">{term ? 'No matches here.' : 'No saved chats here yet.'}</p>}
        {count > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>Show more</button>}
        {list.error && <p role="alert" className="metadata">{list.error}</p>}
        {(list.error || list.next) && <button type="button" disabled={list.busy} onClick={() => void refresh(!list.error)}>
          {list.error ? 'Retry groups' : 'Load more groups'}
        </button>}
      </div>
      <div className="recipient-actions">
        <button type="button" disabled={!groups.readable} onClick={() => choose(create)}><Plus size={18}/>New group</button>
        {manage && <button type="button" onClick={() => choose(manage)}><Settings2 size={18}/>Manage agents</button>}
      </div>
    </div>
  </Dialog>;
}
