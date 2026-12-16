import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { motionPreference } from './interaction-feedback';
import { moveItem } from '../../../packages/domain/contracts';
import { containsPoint, reorderCommit, reorderGesture, reorderScrollDelta, reorderTarget, sameOrder, type ReorderBox } from './reorder-motion';

type Visual = { node: HTMLElement; ghost: HTMLElement; left: number; top: number; x: number; y: number; animation?: Animation };
type Drag<T extends string> = { id: T; scope?: string; x: number; y: number; point: { x: number; y: number }; pointer: number; target: HTMLElement; capture: HTMLElement; touch: boolean; surface: boolean; active: boolean; initial: T[]; order: T[]; timer?: ReturnType<typeof setTimeout>; frame?: number; lastFrame?: number; visual?: Visual; entered?: ReorderBox };
const interactiveSurface = 'button,a,input,textarea,select,option,label,summary,.widget-options,[contenteditable]:not([contenteditable="false"]),[tabindex],[data-reorder-no-drag],[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="combobox"],[role="slider"],[role="spinbutton"],[role="textbox"],[role="option"],[role="listbox"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="treeitem"]';
const reducedMotion = () => motionPreference().matches;
const box = (element: HTMLElement): ReorderBox => {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
};

/** Opt-in motion adds a move handle and a surface hold; Alt+arrows stay equivalent. */
export function useReorder<T extends string>(items: T[], save: (items: T[]) => boolean | void | Promise<boolean | void>, group: string, options: { motion?: boolean; touchHold?: boolean; hold?: boolean; axis?: 'vertical' | 'horizontal'; disabled?: boolean; scope?: string } = {}) {
  const motion = Boolean(options.motion);
  const touchHold = Boolean(options.touchHold);
  const hold = Boolean(options.hold);
  const horizontal = options.axis === 'horizontal';
  const [preview, setPreview] = useState<T[] | null>(null);
  const [dragging, setDragging] = useState<T | null>(null);
  const [announcement, announce] = useState('');
  const [saving, setSaving] = useState(false);
  const persistence = useRef({ active: true, pending: false });
  const state = useRef<Drag<T> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const positions = useRef<Map<string, ReorderBox>>(new Map());
  const before = useRef<Map<string, ReorderBox> | null>(null);
  const animations = useRef(new Map<HTMLElement, Animation>());
  const ending = useRef<Visual | null>(null);
  const focusAfterMove = useRef<HTMLElement | null>(null);
  const suppressClick = useRef(false);
  const clickGuard = useRef<{ surface: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  const latest = useRef({ items, save, disabled: options.disabled, scope: options.scope }); latest.current = { items, save, disabled: options.disabled, scope: options.scope };
  const persist = (next: T[], id: T) => {
    if (latest.current.disabled || persistence.current.pending) return;
    const owner = persistence.current;
    try {
      const result = latest.current.save(next);
      if (result && typeof result === 'object' && typeof result.then === 'function') {
        owner.pending = true; setSaving(true); announce('Saving move…');
        void result.then(value => { if (owner.active) announce(value === false ? 'Move unconfirmed. Check the original save.' : `Moved to position ${next.indexOf(id) + 1} of ${next.length}.`); },
          () => { if (owner.active) announce('Move unconfirmed. Check the original save.'); }).finally(() => { owner.pending = false; if (owner.active) setSaving(false); });
      } else announce(result === false ? 'Move could not be saved.' : `Moved to position ${next.indexOf(id) + 1} of ${next.length}.`);
    } catch { announce('Move could not be saved.'); }
  };
  useEffect(() => { const owner = { active: true, pending: false }; persistence.current = owner; return () => { owner.active = false; }; }, []);
  const nodes = () => [...(containerRef.current?.children ?? [])].filter((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.reorderGroup === group && Boolean(node.dataset.reorderItem));
  const layoutBox = (node: HTMLElement) => {
    const rect = box(node);
    if (animations.current.has(node)) {
      const transform = getComputedStyle(node).transform;
      if (transform !== 'none') { const matrix = new DOMMatrixReadOnly(transform); rect.left -= matrix.m41; rect.top -= matrix.m42; }
    }
    return rect;
  };
  const captureBefore = () => { if (motion) before.current = new Map(nodes().map(node => [node.dataset.reorderItem!, box(node)])); };
  const clearVisual = (visual: Visual) => {
    visual.animation?.cancel(); visual.ghost.remove(); delete visual.node.dataset.reorderPlaceholder;
    if (ending.current === visual) ending.current = null;
  };
  const stopAnimations = () => { for (const animation of animations.current.values()) animation.cancel(); animations.current.clear(); };
  const clearClickGuard = () => { if (clickGuard.current) clearTimeout(clickGuard.current.timer); clickGuard.current = null; suppressClick.current = false; };
  const followPointer = (drag: Drag<T>) => {
    if (drag.visual) {
      drag.visual.x = drag.point.x - drag.x; drag.visual.y = drag.point.y - drag.y;
      drag.visual.ghost.style.transform = `translate3d(${drag.visual.x}px,${drag.visual.y}px,0)`;
    }
  };
  const previewAtPointer = (drag: Drag<T>) => {
    if (!motion || !containerRef.current) return;
    // Keep a preview stable while the pointer remains in the area just entered.
    // Variable-width cards can repack several grid cells after one insertion.
    if (drag.entered && containsPoint(drag.entered, drag.point)) return;
    drag.entered = undefined;
    const slots = nodes().map(node => ({ id: node.dataset.reorderItem as T, ...layoutBox(node) }));
    const over = reorderTarget(drag.point, slots);
    if (!over || over === drag.id) return;
    const from = drag.order.indexOf(drag.id), to = drag.order.indexOf(over);
    if (from < 0 || to < 0) return;
    captureBefore(); drag.entered = slots.find(slot => slot.id === over);
    drag.order = moveItem(drag.order, from, to); setPreview([...drag.order]);
  };
  const finish = (commit: boolean) => {
    const drag = state.current; if (!drag) return;
    clearTimeout(drag.timer); if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
    captureBefore();
    if (drag.visual) { drag.visual.ghost.classList.add('reorder-settling'); ending.current = drag.visual; }
    state.current = null; setPreview(null); setDragging(null);
    if (containerRef.current) delete containerRef.current.dataset.reorderActive;
    if (drag.active) {
      clearClickGuard(); suppressClick.current = true;
      if (motion) clickGuard.current = { surface: drag.capture, timer: setTimeout(clearClickGuard, 500) };
      else setTimeout(() => { suppressClick.current = false; }, 0);
      const next = reorderCommit(drag.initial, latest.current.items, drag.order, commit && drag.scope === latest.current.scope);
      if (next) {
        persist(next, drag.id);
      } else announce(commit && sameOrder(drag.initial, drag.order) ? 'Position unchanged.' : 'Move cancelled.');
    }
    if (drag.capture.hasPointerCapture(drag.pointer)) drag.capture.releasePointerCapture(drag.pointer);
  };
  const start = (drag: Drag<T>) => {
    if (drag.active || state.current !== drag) return;
    clearTimeout(drag.timer);
    if (motion) {
      const node = nodes().find(item => item.dataset.reorderItem === drag.id);
      if (!node) { finish(false); return; }
      if (ending.current) clearVisual(ending.current);
      const rect = box(node), ghost = node.cloneNode(true) as HTMLElement;
      ghost.removeAttribute('data-reorder-group'); ghost.removeAttribute('data-reorder-item'); ghost.removeAttribute('data-reorder-placeholder'); ghost.removeAttribute('id');
      for (const child of ghost.querySelectorAll('[id]')) child.removeAttribute('id');
      ghost.classList.remove('dragging'); ghost.classList.add('reorder-floating'); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true;
      Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      // Keep inherited component styling, outside its clipping scroll surface.
      // Fixed positioning lets the picked-up item follow the pointer unchanged.
      const host = node.closest<HTMLElement>('[data-reorder-host],.home-page');
      if (!host) { finish(false); return; }
      host.append(ghost);
      node.dataset.reorderPlaceholder = 'true';
      drag.visual = { node, ghost, left: rect.left, top: rect.top, x: 0, y: 0 };
      if (containerRef.current) containerRef.current.dataset.reorderActive = 'true';
      const selection = window.getSelection();
      if (selection?.anchorNode && node.contains(selection.anchorNode)) selection.removeAllRanges();
      followPointer(drag);
    }
    drag.active = true; setDragging(drag.id); setPreview(drag.order);
    // Capture on the stable scrolling surface: moving a keyed item in the DOM can
    // release capture on that item and silently cancel the gesture.
    drag.capture.setPointerCapture(drag.pointer);
    if (motion) {
      const scroll = (time: number) => {
        if (state.current !== drag || !drag.active) return;
        const rect = drag.capture.getBoundingClientRect(), elapsed = drag.lastFrame === undefined ? 16 : time - drag.lastFrame;
        drag.lastFrame = time;
        if (horizontal && drag.point.y >= rect.top && drag.point.y <= rect.bottom) {
          const left = Math.max(0, rect.left), right = Math.min(window.innerWidth, rect.right), oldLeft = drag.capture.scrollLeft;
          drag.capture.scrollLeft += reorderScrollDelta(drag.point.x, left, right, elapsed);
          const delta = drag.capture.scrollLeft - oldLeft;
          if (delta) {
            if (drag.entered) drag.entered = { ...drag.entered, left: drag.entered.left - delta };
            previewAtPointer(drag);
          }
        } else if (!horizontal && drag.point.x >= rect.left && drag.point.x <= rect.right) {
          const top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom), oldTop = drag.capture.scrollTop;
          drag.capture.scrollTop += reorderScrollDelta(drag.point.y, top, bottom, elapsed);
          const delta = drag.capture.scrollTop - oldTop;
          if (delta) {
            if (drag.entered) drag.entered = { ...drag.entered, top: drag.entered.top - delta };
            previewAtPointer(drag);
          }
        }
        drag.frame = requestAnimationFrame(scroll);
      };
      drag.frame = requestAnimationFrame(scroll);
    }
  };
  useLayoutEffect(() => {
    // Cancel even a pending hold when the visible order or its owner changes.
    const drag = state.current;
    if (drag && (options.disabled || drag.scope !== options.scope || !sameOrder(drag.initial, items))) {
      finish(false);
      return;
    }
    const container = containerRef.current;
    if (!motion || !container) return;
    container.dataset.reorderMotion = 'true';
    const elements = nodes(), next = new Map(elements.map(node => [node.dataset.reorderItem!, layoutBox(node)]));
    const moved = [...next].some(([id, rect]) => {
      const previous = positions.current.get(id);
      return previous && (Math.abs(previous.left - rect.left) > .5 || Math.abs(previous.top - rect.top) > .5);
    });
    if (moved && before.current) {
      for (const node of elements) {
        const id = node.dataset.reorderItem!, from = before.current?.get(id) ?? positions.current.get(id), to = next.get(id)!;
        animations.current.get(node)?.cancel(); animations.current.delete(node);
        if (!from || reducedMotion() || node.dataset.reorderPlaceholder) continue;
        const x = from.left - to.left, y = from.top - to.top;
        if (Math.abs(x) < .5 && Math.abs(y) < .5) continue;
        const animation = node.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: 'translate(0,0)' }], { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)' });
        animations.current.set(node, animation);
        void animation.finished.then(() => { if (animations.current.get(node) === animation) animations.current.delete(node); }, () => {});
      }
    }
    positions.current = next; before.current = null;
    if (focusAfterMove.current?.isConnected) focusAfterMove.current.focus({ preventScroll: true });
    focusAfterMove.current = null;
    const visual = ending.current;
    if (visual && !visual.animation) {
      const target = next.get(visual.node.dataset.reorderItem!);
      if (!target || reducedMotion()) clearVisual(visual);
      else {
        visual.animation = visual.ghost.animate([
          { transform: `translate3d(${visual.x}px,${visual.y}px,0)` },
          { transform: `translate3d(${target.left - visual.left}px,${target.top - visual.top}px,0)` },
        ], { duration: 180, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards' });
        void visual.animation.finished.then(() => { if (ending.current === visual) clearVisual(visual); }, () => {});
      }
    }
  });
  useEffect(() => {
    const click = (event: MouseEvent) => {
      const guard = clickGuard.current;
      if (!guard) return;
      // A delayed touch click belongs to the drop. A fresh press or keyboard
      // activation remains navigation, including immediately after a move.
      if (event.detail !== 0 && event.target instanceof Node && guard.surface.contains(event.target)) { event.preventDefault(); event.stopPropagation(); }
      clearClickGuard();
    };
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(false); };
    const touchMove = (event: TouchEvent) => { if (state.current?.active) event.preventDefault(); };
    const move = (event: PointerEvent) => {
      const drag = state.current; if (!drag || event.pointerId !== drag.pointer) return;
      drag.point = { x: event.clientX, y: event.clientY };
      const distance = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
      if (!drag.active) {
        const action = reorderGesture(distance, drag.surface, drag.touch, motion, touchHold, hold);
        if (action === 'cancel') { finish(false); return; }
        if (action === 'start') start(drag);
      }
      if (!drag.active) return;
      event.preventDefault();
      if (motion) { followPointer(drag); previewAtPointer(drag); return; }
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(`[data-reorder-group="${group}"][data-reorder-item]`);
      const over = target?.dataset.reorderItem as T | undefined;
      if (over && over !== drag.id) { drag.order = moveItem(drag.order, drag.order.indexOf(drag.id), drag.order.indexOf(over)); setPreview([...drag.order]); }
      const box = drag.capture.getBoundingClientRect();
      if (event.clientY < box.top + 40) drag.capture.scrollBy(0, -16);
      if (event.clientY > box.bottom - 40) drag.capture.scrollBy(0, 16);
    };
    const up = (event: PointerEvent) => { if (event.pointerId === state.current?.pointer) finish(true); };
    const lost = (event: PointerEvent) => { if (event.pointerId === state.current?.pointer) finish(false); };
    const blur = () => finish(false);
    const resize = () => { if (motion) { finish(false); stopAnimations(); positions.current.clear(); } };
    window.addEventListener('keydown', cancel); document.addEventListener('touchmove', touchMove, { passive: false });
    document.addEventListener('pointerdown', clearClickGuard, true); document.addEventListener('click', click, true);
    window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', lost); window.addEventListener('lostpointercapture', lost); window.addEventListener('blur', blur);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('keydown', cancel); document.removeEventListener('touchmove', touchMove);
      document.removeEventListener('pointerdown', clearClickGuard, true); document.removeEventListener('click', click, true); clearClickGuard();
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', lost); window.removeEventListener('lostpointercapture', lost); window.removeEventListener('blur', blur);
      window.removeEventListener('resize', resize);
      const drag = state.current; state.current = null;
      if (drag) {
        clearTimeout(drag.timer); if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
        if (drag.visual) clearVisual(drag.visual);
        if (drag.capture.hasPointerCapture(drag.pointer)) drag.capture.releasePointerCapture(drag.pointer);
      }
      if (ending.current) clearVisual(ending.current);
      stopAnimations();
    };
  }, []);
  const bind = (id: T, surface = false) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || state.current || latest.current.disabled || persistence.current.pending) return;
      if (surface) {
        if (!motion || !(event.target instanceof Element)) return;
        const interactive = event.target.closest(interactiveSurface);
        if (interactive && event.currentTarget.contains(interactive)) return;
      }
      if (ending.current) clearVisual(ending.current);
      const touch = event.pointerType === 'touch';
      const drag: Drag<T> = { id, scope: latest.current.scope, x: event.clientX, y: event.clientY, point: { x: event.clientX, y: event.clientY }, pointer: event.pointerId, target: event.currentTarget, capture: event.currentTarget.closest<HTMLElement>('[data-reorder-scroll]') ?? event.currentTarget, touch, surface, active: false, initial: [...latest.current.items], order: [...latest.current.items] };
      state.current = drag;
      if (surface || drag.touch || motion || hold) drag.timer = setTimeout(() => { if (state.current === drag) start(drag); }, 350);
    },
  });
  const bindSurface = (id: T) => ({
    ...bind(id, true),
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => { if (state.current?.id === id && state.current.active) event.preventDefault(); },
  });
  const move = (id: T, to: number) => {
    if (state.current || latest.current.disabled || persistence.current.pending || items.indexOf(id) < 0) return;
    const next = moveItem(items, items.indexOf(id), to);
    if (sameOrder(next, items)) return;
    captureBefore();
    if (motion && document.activeElement instanceof HTMLElement && containerRef.current?.contains(document.activeElement)) focusAfterMove.current = document.activeElement;
    persist(next, id);
  };
  const order = motion && state.current && !sameOrder(state.current.initial, items) ? items : preview ?? items;
  return { order, dragging, announcement, saving, bind, bindSurface, move, cancel: () => finish(false), suppressClick, containerRef };
}
