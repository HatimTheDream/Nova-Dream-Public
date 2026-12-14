import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { CheckSquare2, ChevronDown, RefreshCw } from './icons';
import type { TodayGroup } from './today-list';

type Props = {
  title: 'To-Do' | 'Daily Routines';
  group: TodayGroup;
  toggle?: () => void;
  children: ReactNode;
};

export function TodayList({ title, group, toggle, children }: Props) {
  const { left, done, skipped, hidden } = group;
  const finished = done + skipped;
  const control = useRef<HTMLButtonElement>(null);
  const lastCheck = useRef<HTMLElement | null>(null);
  // The focused checkbox leaves the DOM when a completion is hidden.
  useLayoutEffect(() => {
    const previous = lastCheck.current;
    if (!previous || previous.isConnected) return;
    lastCheck.current = null;
    if (hidden && document.activeElement === document.body) control.current?.focus();
  });
  if (!left && !finished) return null;
  const Icon = title === 'To-Do' ? CheckSquare2 : RefreshCw;
  const label = hidden ? 'Show finished' : 'Hide finished';
  const summary = [left ? left + ' left' : '', done ? done + ' done' : '', skipped ? skipped + ' skipped' : '']
    .filter(Boolean).join(' · ');

  return (
    <section className="task-group" aria-label={title}
      onFocusCapture={event => { lastCheck.current = event.target.closest('.check-button'); }}>
      <div className="task-group-heading">
        <div className="today-heading">
          <Icon size={18} aria-hidden="true" />
          <h2>{title}</h2>
          <span className="count">{summary}</span>
        </div>
        {toggle && finished > 0 && (
          <button ref={control} className="today-toggle text-button" type="button" onClick={toggle}
            aria-label={label} aria-expanded={!hidden}>
            {label}<ChevronDown size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}
