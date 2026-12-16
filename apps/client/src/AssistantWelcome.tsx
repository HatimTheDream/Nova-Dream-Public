import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppIconChoice, Draft, Snapshot } from '../../../packages/domain/contracts';
import { dayOptions, draftSelection, planDayBrief, type DayOptions } from './assistant-day';
import { CalendarDays, Device, Folder, MailOpen, Sparkles, Users, type Icon } from './icons';
import { NovaAssistantMark } from './NovaAssistantMark';
import { assistantLead } from './assistant-people';
import { Dialog } from './ui';
import './assistant-welcome.css';

type Props = {
  snapshot: Snapshot;
  draft: Draft;
  appIcon: AppIconChoice;
  work: boolean;
  blocked: boolean;
  insert: (text: string, expected: Draft) => boolean;
  undo?: () => void;
  recipients: ReactNode;
  project: () => void;
  team: () => void;
  browser: () => void;
};

const ideas = [
  ['Test it', 'Suggest one small experiment to test the idea and how I’ll know if it works.'],
  ['Build on it', 'Show me three ways to develop the idea. Pick one and explain the first step.'],
  ['Challenge it', 'Find the biggest assumption behind the idea and one way to challenge it.'],
];

const replies = [
  ['Reply', 'Draft a concise, friendly reply in my voice. Ask me for any missing facts before making a commitment.'],
  ['Ask a question', 'Draft a short reply that asks for the missing detail I need before deciding.'],
  ['Decline', 'Draft a warm, direct way to say no. Don’t invent a reason or offer a new commitment.'],
];

type Review = { before: Draft; day?: DayOptions; reply?: boolean };
function StarterReview({ snapshot, draft, blocked, insert, review, close }:
  Pick<Props, 'snapshot' | 'draft' | 'blocked' | 'insert'> & { review: Review; close: () => void }) {
  const { before, day, reply } = review;
  const options = reply ? replies : ideas;
  const [direction, setDirection] = useState(0);
  const [time, setTime] = useState(0);
  const [selected, select] = useState(() => new Set(day?.items.map(item => item.id)));
  const [previous, remember] = useState<Set<string>>();
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = list.current;
    if (!panel) return;
    const first = previous && panel.querySelector('input:checked')?.parentElement;
    // Scroll only the checklist, leaving focus on Fit or Undo.
    panel.scrollTop = first ? panel.scrollTop + first.getBoundingClientRect().top - panel.getBoundingClientRect().top : 0;
  }, [previous]);
  const selection = day && draftSelection(day, selected, time);
  const [error, setError] = useState('');
  const writing = !!before.text.trim();
  const lead = reply ? 'Ask me to paste or summarize the message first. ' : 'Ask me to describe my idea first. ';
  const prompt = (writing ? '' : lead) + options[direction][1] + (reply ? ' Show me the draft here. Do not send it.' : '');
  const changed = blocked || draft.text !== before.text || draft.projectId !== before.projectId;
  const add = () => {
    if (changed) return;
    try {
      const text = day ? planDayBrief(snapshot, Date.now(), draft.projectId, { shown: day, selected, time }) : prompt;
      if (before.text.endsWith(text)) return setError('This suggestion is already at the end of your draft.');
      if (before.text.length + (before.text ? 2 : 0) + text.length > 100000) return setError('Shorten the draft to make room.');
      if (!insert(text, before)) return setError('Check your current draft, then try again.');
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Review the current tasks again.');
    }
  };
  return <Dialog title={day ? 'Plan My Day' : reply ? 'Draft A Reply' : 'Explore An Idea'} size="choice" close={close}>
    <div className="starter-review">
      {day ? <>
        <strong>How much time do you have?</strong>
        <div className="starter-options" role="group" aria-label="Available time">
          {[0, 15, 30, 60].map(minutes => <button type="button" key={minutes}
            aria-pressed={minutes === time} onClick={() => { if (previous) select(previous); remember(undefined); setTime(minutes); }}>{minutes ? minutes + ' min' : 'Not sure'}</button>)}
        </div>
        {day.items.length ? <>
          <div className="starter-count"><strong>{day.projectId ? 'This project' : 'Today’s tasks'}</strong>
            <span>{selected.size} of {day.items.length} selected</span></div>
          {selection && <div className="starter-budget" data-over={selection.over > 0 || undefined}>
            <div><strong role="status"><span className="sr-only">{selected.size} of {day.items.length} tasks. </span>{selection.summary}</strong>
              {previous ? <button type="button" className="text-button" onClick={() => { select(previous); remember(undefined); }}>Undo Fit</button>
                : time > 0 && selection.fit.size > 0 && selection.fit.size < selected.size &&
                  <button type="button" className="text-button" onClick={() => {
                    remember(selected); select(selection.fit);
                  }}>Fit {time} min</button>}
            </div>
            {time > 0 && (previous || selection.fit.size < selected.size) && <p>
              {previous || selection.fit.size > 0
                ? 'Today’s priorities, using estimates for flexible tasks.'
                : 'No ready, flexible task fits in full. Try a first step.'}
            </p>}
          </div>}
          <p>{day.projectId ? 'This project' : 'Chat and unfiled tasks'} · Titles and estimates only.{day.count > day.items.length && ` Showing the first ${day.items.length} of ${day.count}.`}</p>
          <div className="starter-tasks" ref={list}>
            {day.items.map(item => <label key={item.id}>
              <input type="checkbox" checked={selected.has(item.id)} onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) next.add(item.id); else next.delete(item.id);
                remember(undefined); select(next);
              }}/>
              <span dir="auto">{item.title}</span>{item.minutes > 0 && <small>{item.minutes} min</small>}
            </label>)}
          </div>
        </> : <p>Start with one priority. Nova will ask what you’d like to finish today.</p>}
      </> : <>
        <strong>{reply ? 'How would you like to respond?' : 'What would help most?'}</strong>
        <div className="starter-options" role="group" aria-label={reply ? 'Reply type' : 'Idea direction'}>
          {options.map(([label], i) => <button type="button" key={label} aria-pressed={direction === i}
            onClick={() => setDirection(i)}>{label}</button>)}
        </div>
        <p className="starter-preview" aria-live="polite">{prompt}</p>
      </>}
      {changed || error ? <p className="field-error" role="alert">{changed ? 'Your draft changed. Reopen this suggestion to continue.' : error}</p> :
        <p>{writing ? 'Adds to the end of your draft.' : 'Review and edit before sending.'}</p>}
      <button type="button" className="primary" disabled={changed} onClick={add}>Add to draft</button>
    </div>
  </Dialog>;
}

function Starter({ icon: Mark, label, hint, action, review, disabled }: {
  icon: Icon; label: string; hint: string; action: () => void; review?: boolean; disabled?: boolean;
}) {
  return <button type="button" aria-label={label} aria-haspopup={review ? 'dialog' : undefined}
    disabled={disabled} onClick={action}>
    <Mark size={21}/><span>{label}<small>{hint}</small></span>
  </button>;
}

export function AssistantWelcome(props: Props) {
  const { work, appIcon, draft, snapshot, recipients, blocked, undo } = props;
  const [review, setReview] = useState<Review>();
  const count = useMemo(() => work ? 0 : dayOptions(snapshot, Date.now(), draft.projectId).count,
    [work, snapshot, draft.projectId]);
  const dayHint = count ? count + (count === 1 ? ' task' : ' tasks') + (draft.projectId ? ' in this project' : ' today') : 'Find time to focus';
  return <div className="assistant-welcome" data-writing={!!draft.text || undefined}>
    <div className="starter-art" aria-hidden="true">
      <WelcomeDrawing/>
      <NovaAssistantMark choice={appIcon} width="88" height="88"/>
    </div>
    <h1>{work ? 'What are we working on?' : 'What’s on your mind?'}</h1>
    {!work && !draft.text && <p className="starter-guide">Ask {assistantLead(snapshot)?.value.name ?? 'Nova'} anything or start with a draft.</p>}
    <div className="draft-starters" data-four={!!recipients && !work || undefined}>
      {work ? <>
        <Starter icon={Folder} label="New work project" hint="GitHub or a folder" action={props.project}/>
        <Starter icon={Users} label="Team work" hint="Review assignments" action={props.team}/>
        <Starter icon={Device} label="Host browser" hint="Open the workspace" action={props.browser}/>
      </> : <>
        <Starter icon={CalendarDays} label="Plan My Day" hint={dayHint} review disabled={blocked}
          action={() => setReview({ before: draft, day: dayOptions(snapshot, Date.now(), draft.projectId) })}/>
        <Starter icon={Sparkles} label="Explore An Idea" hint="Find a first step" review disabled={blocked}
          action={() => setReview({ before: draft })}/>
        <Starter icon={MailOpen} label="Draft A Reply" hint="Find the right words" review disabled={blocked}
          action={() => setReview({ before: draft, reply: true })}/>
        {recipients}
      </>}
    </div>
    {undo && <div className="starter-result"><span role="status">Added to draft</span>
      <button type="button" className="text-button starter-undo" onClick={undo}>Undo</button>
    </div>}
    {review && <StarterReview {...props} review={review} close={() => setReview(undefined)}/>}
  </div>;
}

/** A small horizon around the chosen Nova mark. Decorative and adaptive to the theme. */
function WelcomeDrawing() {
  return <svg className="welcome-drawing" aria-hidden="true" viewBox="0 0 380 132" fill="none">
    <circle cx="190" cy="71" r="61" fill="var(--soft-gold)"/>
    <g stroke="var(--gold)" strokeWidth="3.5" strokeLinecap="round">
      <path d="m133 23-6-8m18 0-2-8m-22 28-9-5m138-5 7-7m2 20 10-3"/>
    </g>
    <path d="M14 97q27-17 52-11 22-44 66-16 32 21 70 16 18-2 38-9 30-13 50 10 34-12 65 12-139 20-341-2Z"
      fill="var(--soft-peach)"/>
    <path d="M29 100Q66 66 126 91T239 81Q289 47 326 89q27-5 48 13-78 16-175 14Q83 118 29 100Z"
      fill="var(--soft-violet)"/>
    <path d="M15 104c39-11 56-4 78-6 48-5 64-29 112-9 42 17 70 2 106 6 20 2 39 7 52 12-126 22-262 20-348-3Z"
      fill="var(--soft-gold)"/>
    <path d="M66 104q26-1 55-7m140 1q27-3 51 3" stroke="var(--gold)" strokeWidth="2.5" strokeLinecap="round"/>
    <g stroke="var(--green)" strokeWidth="2" strokeLinecap="round">
      <path d="M112 101q-3-15-14-28m11 21 6-13m166 20q2-9 11-17m-8 10-4-11"/>
    </g>
    <path d="M105 85q-19-6-12-18 10 0 12 18m4 9q-4-13 6-18 6 6-6 18M285 94q0-11 13-15 2 10-13 15m-3 0q-11-6-7-16 9 0 7 16" fill="var(--green)"/>
    <g fill="var(--sky)">
      <circle cx="81" cy="48" r="3"/><circle cx="305" cy="61" r="2.7"/>
    </g>
    <path d="m276 38 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" fill="var(--violet)"/>
    <circle cx="95" cy="33" r="2.7" fill="var(--brand-red)"/>
  </svg>;
}
