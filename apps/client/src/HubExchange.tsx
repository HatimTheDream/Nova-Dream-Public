import { useState } from 'react';
import type { ConversationView, Line } from './hub-conversation';
import { ArrowRight, History, MessageSquare } from './icons';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { Dialog } from './ui';
import './hub-exchange.css';

const stamp = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const lineStatus = (line: Line) => line.skill ? (line.live ? 'Using ' + line.skill : line.skill) : line.live ? (line.tool ? 'Using ' + line.tool : 'Working · ' + line.label)
  : line.meeting ? (line.label === 'summary' ? 'Summary' : 'Contribution') :
    line.label === 'research' ? 'Research ready' : line.label === 'review' ? 'Review ready' : 'Work ready';

type Props = {
  conversation: ConversationView;
  openTeam?: (id: string) => void;
  openMeeting: (id: string) => void;
  select: (id: string) => void;
};
export function HubExchange({ conversation, openTeam, openMeeting, select }: Props) {
  const { focus, previous, flow, latest, timeline } = conversation;
  const [panel, setPanel] = useState<'timeline' | 'compare'>();
  const [note, showNote] = useState<string>();
  const [expanded, expand] = useState<string>();
  if (!focus) return null;
  const selected = panel === 'timeline' ? timeline : [...latest.values()];
  const memory = timeline.find(line => line.id === note && line.notes.length);
  function destination(line: Line) {
    return line.meeting ? () => openMeeting(line.meeting!) :
      line.conversation && openTeam ? () => openTeam(line.conversation!) : undefined;
  }
  function message(line: Line, detail = false) {
    const speaker = line.speaker;
    const prior = latest.get(speaker.id);
    const last = line.live ? (prior?.group === line.group ? prior : undefined) : line;
    const text = last?.text;
    const full = line.id === expanded;
    const original = destination(line);
    return <article className="hub-line" data-live={line.live} key={line.id}>
      <button className="hub-speaker" aria-label={'Select ' + speaker.name} onClick={() => { setPanel(undefined); select(speaker.id); }}>
        <SquareLynx size="roster" appearance={speaker.appearance} accessibility={{ mode: 'decorative' }}/>
      </button>
      <div className="hub-bubble">
        <div className="hub-line-heading"><strong>{speaker.name}</strong>
          <span>{lineStatus(line)}</span></div>
        {detail && <small>{line.title} · {stamp(line.at)}</small>}
        {text && <p dir="auto">{line.live && <b>Last reply · </b>}{full || text.length <= 180 ? text : text.slice(0, 180).trimEnd() + '…'}</p>}
        {line.live && !text && <p>{line.from && previous?.id === line.from
          ? `${previous.speaker.name}’s update is in ${speaker.name}’s brief.` : 'Waiting for the first reply.'}</p>}
        <div className="hub-links">
          {!!line.notes.length && <button className="hub-memory" aria-expanded={memory?.id === line.id}
            onClick={() => showNote(memory?.id === line.id ? undefined : line.id)}>
            <i aria-hidden="true"/>{line.notes.length === 1 ? '1 memory' : line.notes.length + ' memories'} in brief</button>}
          {text && text.length > 180 && <button aria-expanded={full} onClick={() => expand(full ? undefined : line.id)}>{full ? 'Less' : 'Read More'}</button>}
          {original && <button onClick={() => { setPanel(undefined); original(); }}>{line.meeting ? 'Meeting' : 'Conversation'} <ArrowRight size={14}/></button>}
        </div>
        {memory?.id === line.id && <div className="hub-note">
          <strong>In This Brief</strong>
          <p>These saved notes were included as context. They grant no permissions.</p>
          {memory.notes.map(n => <div key={n.id}><small>{n.projectId ? line.title : 'All projects'} · Revision {n.revision}</small>
            <p dir="auto">{n.text}</p></div>)}
        </div>}
      </div>
    </article>;
  }
  return <section className="hub-exchange" aria-label={focus.live && previous ? 'Active pair' : 'Recent work'} data-active={!!flow}>
    <header><div><small>{flow ? 'Handoff In Progress' : focus.live ? 'In Progress' : 'Last Update · ' + stamp(focus.at)}</small>
      <h3>{focus.title}</h3></div>
      <div className="hub-links">
        {latest.size > 1 && <button onClick={() => setPanel('compare')}><MessageSquare size={16}/>Compare</button>}
        <button onClick={() => setPanel('timeline')}><History size={16}/>Timeline</button>
      </div>
    </header>
    <div className="hub-pair" data-paired={!!previous}>
      {previous && <>{message(previous)}<span key={focus.id} className="hub-bridge" aria-hidden="true">{focus.from ? <ArrowRight size={18}/> : <MessageSquare size={18}/>}</span></>}
      {message(focus)}
    </div>
    {previous && <span className="sr-only">{flow || focus.from ? 'Handoff from ' : 'Meeting order, '}{previous.speaker.name} to {focus.speaker.name}</span>}
    {panel && <Dialog title={panel === 'timeline' ? 'Timeline' : 'Latest Replies'} close={() => setPanel(undefined)}>
      <div className="hub-history">
        <p>{panel === 'timeline' ? 'Newest first. Meeting times show the last update to the discussion.' : 'One saved reply per speaker, newest first.'}</p>
        {selected.map(l => message(l, true))}
      </div>
    </Dialog>}
  </section>;
}

export function HubFlow({ from, to }: { from: number; to: number }) {
  if (from < 0 || to < 0 || from === to) return null;
  const x = (index: number) => index ? 100 + 200 * (index - 1) : 700;
  const start = x(from), end = x(to);
  const path = from && to ? `M${start} 64 C${start} 4 ${end} 4 ${end} 64` :
    `M${start} ${from ? 64 : 0} C${start} 32 ${end} 32 ${end} ${to ? 64 : 0}`;
  return <g className="hub-path" aria-hidden="true">
    <path d={path} vectorEffect="non-scaling-stroke"/>
    <path d={path} pathLength="100" vectorEffect="non-scaling-stroke"/>
    <circle cx={end} cy={to ? 62 : 2} r={5}/>
  </g>;
}
