import { useLayoutEffect } from 'react';
import { isElement, isHTMLElement, ownerWindowOf } from '@ui/owner-window';

const openTriggers = new WeakSet<HTMLElement>();

export function isOpenMenuTrigger(target: EventTarget | null) {
  return isHTMLElement(target) && openTriggers.has(target);
}

/** Consume the closing activation before it reaches the button's opening handler. */
export function useMenuTrigger(trigger: HTMLElement | null | undefined, close: () => void) {
  useLayoutEffect(() => {
    if (!trigger) return;
    openTriggers.add(trigger);
    const dismiss = (event: MouseEvent | KeyboardEvent) => {
      if (!event.composedPath().includes(trigger)) return;
      if (isElement(event.target)) {
        const inner = event.target.closest('button, [role="button"]');
        if (inner && inner !== trigger && trigger.contains(inner)) return;
      }
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.target !== trigger) return;
      if (event.key === 'Enter' && !event.repeat) dismiss(event);
      if (event.key === ' ') event.preventDefault();
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.target === trigger && event.key === ' ') dismiss(event);
    };
    // The trigger's own window: a menu drawn in another window has its trigger there
    const win = ownerWindowOf(trigger);
    win.addEventListener('click', dismiss, true);
    win.addEventListener('keydown', keyDown, true);
    win.addEventListener('keyup', keyUp, true);
    return () => {
      openTriggers.delete(trigger);
      win.removeEventListener('click', dismiss, true);
      win.removeEventListener('keydown', keyDown, true);
      win.removeEventListener('keyup', keyUp, true);
    };
  }, [trigger, close]);
}
