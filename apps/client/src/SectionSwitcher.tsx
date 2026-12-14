import { useLayoutEffect, useRef, useState } from 'react';
import type { ModuleId } from '../../../packages/domain/contracts';
import { ArrowDown, ArrowUp, Settings, type Icon } from './icons';
import { Dialog } from './ui';

type Props = {
  items: { id: ModuleId; label: string; icon: Icon }[];
  current: ModuleId | 'settings' | null;
  open: (id: ModuleId | 'settings') => boolean;
  close: () => void;
  move: (id: ModuleId, to: number) => void;
  announcement: string;
  updateAvailable: boolean;
};

/** Both order controls use the same layout and persistence as the navigation rail. */
export function SectionSwitcher({ items, current, open, close, move, announcement, updateAvailable }: Props) {
  const [editing, setEditing] = useState(false);
  const moved = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const button = moved.current;
    moved.current = null;
    if (button?.isConnected) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest' });
    }
  });
  const options = [...items, { id: 'settings' as const, label: 'Settings', icon: Settings }];

  return <Dialog title={editing ? 'Section Order' : 'Switch Section'} size="choice" close={close}>
    <div className="section-chooser">
      {editing ? <ol className="section-order" aria-label="Section order">
        {items.map(({ id, icon: Glyph, label }, index) => (
          <li key={id}>
            <Glyph size={18}/><span>{label}</span>
            {[-1, 1].map(delta => {
              const Arrow = delta < 0 ? ArrowUp : ArrowDown;
              const target = index + delta;
              const blocked = target < 0 || target >= items.length;
              return <button key={delta} className="icon-button" aria-disabled={blocked}
                aria-label={`Move ${label} ${delta < 0 ? 'earlier' : 'later'}`}
                onClick={event => {
                  if (blocked) return;
                  moved.current = event.currentTarget;
                  move(id, target);
                }}><Arrow size={17}/></button>;
            })}
          </li>
        ))}
      </ol> : <div className="section-choices">
        {options.map(({ id, label, icon: Glyph }) => <button key={id}
          aria-current={current === id ? 'page' : undefined}
          aria-description={id === 'settings' && updateAvailable ? 'Software update available' : undefined}
          onClick={() => { close(); open(id); }}><Glyph size={18}/>{label}</button>)}
      </div>}
      <button className="section-edit" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit Order'}</button>
      {editing && <span className="sr-only" role="status">{announcement}</span>}
    </div>
  </Dialog>;
}
