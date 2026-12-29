import { useShowTooltips } from '@utils/store/tooltip-settings';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { ownerWindowOf } from '@ui/owner-window';
import { HintOverlay, HINT_DELAY_MS, HELP_DELAY_MS } from './hint-tooltip';

type Part = string | null | undefined;
export type HintParts = { full?: Part } & (
  | { help: Part; state?: Part }
  | { state: Part; help?: Part }
);

export function hintText(parts: HintParts, enabled: boolean) {
  return enabled
    ? (parts.full ?? [parts.help, parts.state].filter(Boolean).join('\n'))
    : parts.state;
}

interface ActiveHint {
  anchor: HTMLElement;
  read: () => HintParts;
  focus: boolean;
}

let current: ActiveHint | null = null;
const listeners = new Set<(active: ActiveHint | null) => void>();

export function warningAt(anchor: HTMLElement, state: string | undefined) {
  if (current?.anchor === anchor && current.read().state === state) return;
  if (state) activate({ anchor, focus: false, read: () => ({ state }) });
  else if (current?.anchor === anchor) activate(null);
}

function activate(next: ActiveHint | null) {
  current = next;
  for (const listener of listeners) listener(next);
}

/** Shared event handlers keep rows and ports free of timers, subscriptions and markers. */
export function hintProps(parts: HintParts | (() => HintParts)) {
  const show = (event: SyntheticEvent<HTMLElement>) => {
    const anchor = event.currentTarget;
    const focus = event.type === 'focus';
    if (
      focus &&
      !anchor.matches(':focus-visible') &&
      !(
        event.target === anchor.ownerDocument.activeElement &&
        anchor.ownerDocument.activeElement?.matches(':focus-visible')
      )
    )
      return;
    if (
      current &&
      anchor.contains(current.anchor) &&
      (current.anchor !== anchor || current.focus === focus)
    )
      return;
    if ('buttons' in event && event.buttons) return;
    activate({ anchor, focus, read: typeof parts === 'function' ? parts : () => parts });
  };
  return { 'data-hint-anchor': '', onMouseOver: show, onFocusCapture: show };
}

export function HintHost() {
  const [active, setActive] = useState<ActiveHint | null>(null);
  useEffect(() => {
    listeners.add(setActive);
    return () => {
      listeners.delete(setActive);
      if (!listeners.size) current = null;
    };
  }, []);
  return active && <ActiveOverlay active={active} />;
}

function ActiveOverlay({ active }: { active: ActiveHint }) {
  const { anchor, focus, read } = active;
  const enabled = useShowTooltips();
  const [ready, setReady] = useState(false);
  const [parts, setParts] = useState(read);
  useEffect(() => {
    const win = ownerWindowOf(anchor);
    const rect = anchor.getBoundingClientRect();
    const hide = () => {
      if (current === active) activate(null);
    };
    const moved = (e: MouseEvent) => {
      if (focus && !anchor.contains(anchor.ownerDocument.elementFromPoint(e.clientX, e.clientY)))
        hide();
    };
    const check = () => {
      const now = anchor.getBoundingClientRect();
      if (
        !anchor.isConnected ||
        now.left !== rect.left ||
        now.top !== rect.top ||
        now.width !== rect.width ||
        now.height !== rect.height
      )
        hide();
      else frame = win.requestAnimationFrame(check);
    };
    let frame = win.requestAnimationFrame(check);
    const words = read();
    setParts(words);
    setReady(false);
    const timer = win.setTimeout(() => setReady(true), words.state ? HINT_DELAY_MS : HELP_DELAY_MS);
    const leave = focus ? 'focusout' : 'mouseleave';
    anchor.addEventListener(leave, hide);
    win.addEventListener('blur', hide);
    win.addEventListener('pointerdown', hide, true);
    win.addEventListener('wheel', hide, true);
    if (focus) win.addEventListener('mousemove', moved, true);
    return () => {
      win.cancelAnimationFrame(frame);
      win.clearTimeout(timer);
      anchor.removeEventListener(leave, hide);
      win.removeEventListener('blur', hide);
      win.removeEventListener('pointerdown', hide, true);
      win.removeEventListener('wheel', hide, true);
      win.removeEventListener('mousemove', moved, true);
    };
  }, [active, anchor, focus, read]);
  const text = hintText(parts, enabled);
  return ready && text ? (
    <HintOverlay kind={parts.state ? 'state' : 'help'} text={text} anchor={anchor} />
  ) : null;
}
