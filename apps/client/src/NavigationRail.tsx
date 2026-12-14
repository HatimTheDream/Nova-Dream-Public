import { useEffect, useRef } from 'react';
import type { ModuleId } from '../../../packages/domain/contracts';
import { Settings, type Icon } from './icons';
import { NavigationLabels } from './NavigationLabels';
import { NavigationOptions } from './NavigationOptions';
import type { useReorder } from './useReorder';

type Props = {
  modules: Record<ModuleId, { label: string; icon: Icon; color: string }>;
  nav: ReturnType<typeof useReorder<ModuleId>>;
  current: ModuleId | 'settings' | null;
  visible: boolean;
  close: () => void;
  open: (id: ModuleId | 'settings') => boolean;
  menu: ModuleId | null;
  setMenu: (id: ModuleId | null) => void;
  updateAvailable: boolean;
};

export function NavigationRail({ modules, nav, current, visible, close, open, menu, setMenu, updateAvailable }: Props) {
  const trigger = useRef<HTMLElement | null>(null);
  const focused = useRef<string | null>(null);
  // At a breakpoint the browser can blur a hidden button before delivering
  // the media change. Only transfer focus while it still belongs to the rail.
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 800px)');
    const reset = () => { focused.current = null; };
    const change = () => {
      if (!narrow.matches) return;
      setMenu(null);
      const label = focused.current;
      reset();
      const active = document.activeElement;
      if (!label || (active !== document.body && !active?.closest('#main-navigation'))) return;
      const target = document.querySelector<HTMLButtonElement>(`.bottom-navigation button[aria-label="${CSS.escape(label)}"]`);
      target?.focus({ preventScroll: true });
    };
    narrow.addEventListener('change', change);
    window.addEventListener('blur', reset);
    return () => {
      narrow.removeEventListener('change', change);
      window.removeEventListener('blur', reset);
    };
  }, [setMenu]);

  const options = (id: ModuleId, button: HTMLElement) => {
    if (nav.dragging || nav.suppressClick.current) return;
    trigger.current = button;
    setMenu(id);
  };
  return <NavigationLabels placement="right" suspended={Boolean(nav.dragging)}>
    <nav id="main-navigation" className="primary-rail" data-reorder-host aria-label="Main navigation" hidden={!visible}
      onFocusCapture={event => {
        if (event.target.matches('[data-navigation-label]')) focused.current = event.target.getAttribute('aria-label');
      }}
      onBlurCapture={event => {
        const outside = event.relatedTarget ? !event.currentTarget.contains(event.relatedTarget) : matchMedia('(min-width:801px)').matches;
        if (outside) focused.current = null;
      }}
      onKeyDown={event => {
        if (!event.defaultPrevented && event.key === 'Escape' && !menu) { event.preventDefault(); close(); }
      }}>
      <div className="rail-modules" ref={nav.containerRef} data-reorder-scroll>
        {nav.order.map((id, index) => {
          const { icon: Glyph, label, color } = modules[id];
          return <div key={id} className="nav-item-wrap" data-reorder-group="navigation" data-reorder-item={id}>
            <button className={`nav-item ${color} ${current === id ? 'active' : ''} ${nav.dragging === id ? 'dragging' : ''}`}
              aria-label={label} aria-description="Hold or drag to move. Alt and Up or Down also changes position."
              aria-current={current === id ? 'page' : undefined} data-navigation-label={label} {...nav.bind(id)}
              onClick={() => { if (!nav.suppressClick.current) open(id); }}
              onContextMenu={event => { event.preventDefault(); options(id, event.currentTarget); }}
              onKeyDown={event => {
                if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
                  event.preventDefault();
                  nav.move(id, index + (event.key === 'ArrowUp' ? -1 : 1));
                } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault();
                  options(id, event.currentTarget);
                }
              }}>
              <span className="nav-icon"><Glyph size="var(--app-module-glyph-size)"/></span>
            </button>
          </div>;
        })}
      </div>
      <div className="rail-footer">
        <button className={`nav-item neutral ${current === 'settings' ? 'active' : ''}`} aria-label="Settings"
          aria-description={updateAvailable ? 'Software update available' : undefined}
          data-navigation-label={updateAvailable ? 'Settings · update available' : 'Settings'}
          aria-current={current === 'settings' ? 'page' : undefined} onClick={() => open('settings')}>
          <span className="nav-icon"><Settings size="var(--app-module-glyph-size)"/>
            {updateAvailable && <span className="settings-update-dot" aria-hidden="true"/>}
          </span>
        </button>
      </div>
      {menu && <NavigationOptions key={menu} label={modules[menu].label} index={nav.order.indexOf(menu)}
        count={nav.order.length} move={index => nav.move(menu, index)} close={() => setMenu(null)} trigger={trigger.current}/>}
    </nav>
  </NavigationLabels>;
}
