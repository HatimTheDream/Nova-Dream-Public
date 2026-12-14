import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Only a submission from this open message may move focus to its result. */
export function useComposeViewport(open: boolean, source: string, dialog: RefObject<HTMLElement | null>,
  scroll: RefObject<HTMLElement | null>) {
  const request = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    request.current = null;
    const overlay = dialog.current?.parentElement;
    const viewport = window.visualViewport;
    if (!open || !viewport || !overlay) return;
    const update = () => {
      if (viewport.scale !== 1) return;
      overlay.style.setProperty('--compose-height', viewport.height + 'px');
      overlay.style.setProperty('--compose-top', viewport.offsetTop + 'px');
    };
    let frame = 0;
    function resize() {
      update();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pane = scroll.current;
        const input = document.activeElement;
        if (viewport?.scale !== 1 || !pane || !input || !pane.contains(input)) return;
        const field = input.getBoundingClientRect();
        const bounds = pane.getBoundingClientRect();
        // Keep the active editor in view as the keyboard opens without moving the page.
        if (field.top < bounds.top || field.height > pane.clientHeight - 16) {
          pane.scrollTop += field.top - bounds.top - 8;
        } else if (field.bottom > bounds.bottom) {
          pane.scrollTop += field.bottom - bounds.bottom + 8;
        }
      });
    }
    update();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', update);
    return () => {
      request.current = null;
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', update);
    };
  }, [open, source, dialog, scroll]);

  return async (prepare: () => Promise<void>) => {
    const token = Symbol();
    request.current = token;
    const trigger = document.activeElement;
    await prepare();
    requestAnimationFrame(() => {
      if (!open || request.current !== token || !scroll.current || !dialog.current) return;
      if (document.activeElement !== trigger && document.activeElement !== document.body) return;
      const result = scroll.current.querySelector<HTMLElement>('[data-compose-error]') ??
        scroll.current.querySelector<HTMLElement>('.dc-mail-delivery');
      if (!result) return;
      scroll.current.scrollTop = 0;
      result.tabIndex = -1;
      result.focus({ preventScroll: true });
    });
  };
}
