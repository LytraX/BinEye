import { useEffect, useState, type SyntheticEvent } from 'react';
import { tooltipsShown, useShowTooltips } from '@utils/store/tooltip-settings';
import { ownerWindowOf } from '@ui/owner-window';
import { WindowStyles } from '@ui/window-portal/window-styles';
import { HintOverlay, HINT_DELAY_MS, HELP_DELAY_MS } from './hint-tooltip';

type Part = string | null | undefined;
/** A hint's two parts; `full` where both together read otherwise than the state, then the help */
export type HintParts = { full?: Part } & (
  | { help: Part; state?: Part }
  | { state: Part; help?: Part }
);

export function hintText(parts: HintParts, enabled: boolean) {
  return enabled
    ? (parts.full ?? [parts.state, parts.help].filter(Boolean).join('\n'))
    : parts.state;
}

interface ActiveHint {
  anchor: HTMLElement;
  read: () => HintParts;
  focus: boolean;
}

let current: ActiveHint | null = null;
const listeners = new Set<(active: ActiveHint | null) => void>();

let warned: ActiveHint | null = null;

/**
 * The warning of a mark the pointer itself never enters, because it's drawn behind a text field:
 * the field says over which mark the pointer is, and that it's over none
 */
export function warningAt(mark: HTMLElement | undefined) {
  const state = mark?.dataset.warning;
  if (mark && state) {
    if (current?.anchor === mark) return;
    warned = { anchor: mark, focus: false, read: () => ({ state }) };
    activate(warned);
  } else if (warned && current === warned) activate(null);
}

/** Listens from the hover on: a press can come before the hint's own effects have run */
let endPresses: (() => void) | undefined;

function activate(next: ActiveHint | null) {
  endPresses?.();
  endPresses = undefined;
  if (next) {
    const win = ownerWindowOf(next.anchor);
    const press = () => activate(null);
    win.addEventListener('pointerdown', press, true);
    endPresses = () => win.removeEventListener('pointerdown', press, true);
  }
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
    const read = typeof parts === 'function' ? parts : () => parts;
    // One with nothing to say now leaves the hover to the element round it
    if (!hintText(read(), tooltipsShown())) return;
    activate({ anchor, focus, read });
  };
  return { 'data-hint-anchor': '', onMouseOver: show, onFocusCapture: show };
}

/** Shows the hint of the `hintProps` element the pointer or the focus is on: one for the app */
export function HintHost() {
  const [active, setActive] = useState<ActiveHint | null>(null);
  useEffect(() => {
    listeners.add(setActive);
    return () => {
      listeners.delete(setActive);
      if (!listeners.size) activate(null);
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
    win.addEventListener('wheel', hide, true);
    if (focus) win.addEventListener('mousemove', moved, true);
    return () => {
      win.cancelAnimationFrame(frame);
      win.clearTimeout(timer);
      anchor.removeEventListener(leave, hide);
      win.removeEventListener('blur', hide);
      win.removeEventListener('wheel', hide, true);
      win.removeEventListener('mousemove', moved, true);
    };
  }, [active, anchor, focus, read]);
  const text = hintText(parts, enabled);
  return ready && text ? (
    <WindowStyles win={ownerWindowOf(anchor)}>
      <HintOverlay kind={parts.state ? 'state' : 'help'} text={text} anchor={anchor} />
    </WindowStyles>
  ) : null;
}
