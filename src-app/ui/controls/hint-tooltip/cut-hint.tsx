import { useRef } from 'react';
import type { TooltipProps } from '@mui/joy';
import { HintOverlay, useHoverOpen } from './hint-tooltip';

/** The longest text a cut hint shows; past it, "…" */
export const CUT_HINT_MAX = 300;

/** A text bounded for a hint: at most `max` characters (a pair is never split), then "…" */
export function boundedHint(text: string, max = CUT_HINT_MAX): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('') + '…';
}

/** Whether an element's text is cut: its content is wider than its box */
export function isCut(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth + 1;
}

interface CutHintProps {
  /** The full text; by default the element's own text */
  text?: () => string;
  /** A note shown on hover whether or not the text is cut (a duplicate key, a date's kind) */
  note?: string;
  /** The element has the keyboard's focus as the page draws it (a selected row): shown now */
  focused?: boolean;
  placement?: TooltipProps['placement'];
}

/**
 * The hover text of a one-line element that cuts its text with "…": the whole text (bounded to
 * `CUT_HINT_MAX` characters), after the hover delay and on the element's keyboard focus, only
 * while the text is cut. Rendered inside the element, which is positioned; it adds nothing to the
 * element's layout (a hidden marker, and the tooltip's anchor only while it shows).
 */
export function CutHint({ text, note, focused = false, placement = 'top' }: CutHintProps) {
  const marker = useRef<HTMLSpanElement | null>(null);
  const hovered = useHoverOpen(marker, { kind: 'state', focus: true, closeOnPress: true });
  const element = marker.current?.parentElement ?? null;
  let shown: string | null = null;
  if ((hovered || focused) && element) {
    const cut = isCut(element);
    const full = cut ? boundedHint(text ? text() : (element.textContent ?? '')) : null;
    shown =
      full !== null && note ? `${full}\n${note}` : (full ?? (hovered ? (note ?? null) : null));
  }
  return (
    <>
      <span ref={marker} hidden />
      {shown && <HintOverlay kind="state" text={shown} placement={placement} anchor={element} />}
    </>
  );
}
