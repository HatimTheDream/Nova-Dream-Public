import { useLayoutEffect, useRef, useState } from 'react';
import type { ModuleId } from '../../../packages/domain/contracts';
import { ArrowDown, ArrowUp, Settings, type Icon } from './shell-icons';
import { Dialog } from './ui';
import { novaIcon } from './NovaIcon';

export const SectionMark = novaIcon(<>
  <rect x="3" y="3" width="7" height="7" rx="2" fill="currentColor" fillOpacity=".2"/>
  <rect x="14" y="3" width="7" height="7" rx="2"/>
  <rect x="3" y="14" width="7" height="7" rx="2"/>
  <rect x="14" y="14" width="7" height="7" rx="2" fill="currentColor"/>
</>, 'sections', 'SectionMark');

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
        {options.map(({ id, label, icon: Glyph }) => <button key={id} data-section={id}
          aria-current={current === id ? 'page' : undefined}
          aria-description={id === 'settings' && updateAvailable ? 'Software update available' : undefined}
          onClick={() => { close(); open(id); }}><span className="section-glyph"><Glyph size={18}/>
            {id === 'settings' && updateAvailable && <span className="settings-update-dot" aria-hidden="true"/>}
          </span><span>{label}</span></button>)}
      </div>}
      <button className="section-edit" onClick={event => {
        moved.current = event.currentTarget;
        setEditing(!editing);
      }}>{editing ? 'Done' : 'Edit Order'}</button>
      {editing && <span className="sr-only" role="status">{announcement}</span>}
    </div>
  </Dialog>;
}
