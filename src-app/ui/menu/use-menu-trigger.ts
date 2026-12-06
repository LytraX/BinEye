import { useLayoutEffect } from 'react';

const openTriggers = new WeakSet<HTMLElement>();

export function isOpenMenuTrigger(target: EventTarget | null) {
  return target instanceof HTMLElement && openTriggers.has(target);
}

/** Consume the closing activation before it reaches the button's opening handler. */
export function useMenuTrigger(trigger: HTMLElement | null | undefined, close: () => void) {
  useLayoutEffect(() => {
    if (!trigger) return;
    openTriggers.add(trigger);
    const dismiss = (event: MouseEvent | KeyboardEvent) => {
      if (!event.composedPath().includes(trigger)) return;
      if (event.target instanceof Element) {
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
    window.addEventListener('click', dismiss, true);
    window.addEventListener('contextmenu', dismiss, true);
    window.addEventListener('keydown', keyDown, true);
    window.addEventListener('keyup', keyUp, true);
    return () => {
      openTriggers.delete(trigger);
      window.removeEventListener('click', dismiss, true);
      window.removeEventListener('contextmenu', dismiss, true);
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('keyup', keyUp, true);
    };
  }, [trigger, close]);
}
