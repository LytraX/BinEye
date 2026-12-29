import React, { CSSProperties, useContext, useEffect, useRef, useState } from 'react';
import { Tooltip, TooltipProps } from '@mui/joy';
import { useShowTooltips } from '@utils/store/tooltip-settings';
import type { Point } from '@shared/domain/geometry';
import { HintLayer } from '@ui/layers';
import { isIn } from '@ui/pointer-session';
import { ownerDocumentOf, ownerWindowOf, useOwnerDocument } from '@ui/owner-window';

/**
 * The bits sheet's hover texts: small, several lines, and long numbers wrap. They never take the
 * pointer: one over the toolbar must not keep the next control from its hover
 */
const HINT_TOOLTIP_SX = {
  maxWidth: 440,
  whiteSpace: 'pre-line',
  overflowWrap: 'anywhere',
  pointerEvents: 'none',
} as const;

/** The pause before a state appears */
export const HINT_DELAY_MS = 100;
/** The pause before an explanation does: longer, so none opens under a pointer passing by */
export const HELP_DELAY_MS = 500;

const OVERLAY_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
};

type HintOverlayProps = (
  | { kind: 'state' | 'help'; stateText?: never }
  | { kind: 'both'; stateText: string }
) & {
  text: string;
  anchor?: HTMLElement | null;
  placement?: TooltipProps['placement'];
  /** Where the anchor is in its positioned parent (default: all of it) */
  style?: CSSProperties;
};

/**
 * A hover text, open: a Joy tooltip on an anchor laid over its (positioned) parent. It is mounted
 * only while the text shows, so the element it describes has no tooltip of its own to render
 * with every change of its value. It shows in the window its anchor is in.
 */
export function HintOverlay({
  kind,
  stateText,
  text,
  placement = 'top',
  style,
  anchor,
}: HintOverlayProps) {
  const enabled = useShowTooltips();
  const layer = useContext(HintLayer);
  const ownerDoc = useOwnerDocument();
  if (kind === 'help' && !enabled) return null;
  const container = (anchor ? ownerDocumentOf(anchor) : ownerDoc).body;
  return (
    <Tooltip
      open
      size="sm"
      variant="outlined"
      placement={placement}
      sx={{ ...HINT_TOOLTIP_SX, zIndex: layer }}
      title={kind === 'both' && !enabled ? stateText : text}
      disableHoverListener
      disableFocusListener
      disableTouchListener
      slotProps={{
        root: anchor ? { anchorEl: anchor, open: true, container } : { open: true, container },
      }}
    >
      <span
        style={
          anchor ? { display: 'none' } : style ? { ...OVERLAY_STYLE, ...style } : OVERLAY_STYLE
        }
        aria-hidden
      />
    </Tooltip>
  );
}

type HoverHintProps = (
  | { kind: 'help' | 'state'; stateHint?: never }
  | { kind: 'both'; stateHint: (parent: HTMLElement | null) => string | null | undefined }
) & {
  /** The text, made only while it shows (at each render then, so it follows the value) */
  hint: () => string | null;
  disabled?: boolean;
  placement?: TooltipProps['placement'];
};

/** Whether an element's focus is the keyboard's (where `:focus-visible` isn't known, it is) */
function focusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/**
 * Whether the hover of a marker's parent element is open: after the hint delay on the pointer's
 * entry (and, with `focus`, on the element's keyboard focus), closed on its leave, its blur, its
 * window's blur, a press on it, or when the element moved away under a pointer at rest. The
 * listening is on that element itself, so it adds nothing to its render
 */
export function useHoverOpen(
  marker: React.RefObject<HTMLElement | null>,
  {
    kind,
    focus = true,
    closeOnPress = true,
  }: { kind: 'help' | 'state' | (() => 'help' | 'state'); focus?: boolean; closeOnPress?: boolean }
): boolean {
  const [open, setOpen] = useState(false);
  const kindRef = useRef(kind);
  kindRef.current = kind;
  /** Where the pointer is, for a hover; none for the keyboard's focus */
  const pointer = useRef<Point | null>(null);
  /** Where the element was at the pointer's entry */
  const place = useRef<DOMRect | null>(null);

  useEffect(() => {
    const element = marker.current?.parentElement;

    if (!element) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const openSoon = () => {
      clear();
      const read = kindRef.current;
      const state = (typeof read === 'function' ? read() : read) === 'state';
      timer = setTimeout(() => setOpen(true), state ? HINT_DELAY_MS : HELP_DELAY_MS);
    };
    const follow = (e: MouseEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    };
    const win = ownerWindowOf(element);
    // The window's own events only while the pointer or the focus is here: a sheet has thousands
    // of these elements, and each would hear every press and every turn of the wheel
    const watch = () => {
      // WebKit on macOS tells a window without the focus nothing of the pointer leaving it
      win.addEventListener('blur', leave);
      win.addEventListener('pointerdown', leave, true);
      win.addEventListener('wheel', leave, true);
    };
    const unwatch = () => {
      win.removeEventListener('blur', leave);
      win.removeEventListener('pointerdown', leave, true);
      win.removeEventListener('wheel', leave, true);
      win.removeEventListener('mousemove', leaveFocus, true);
    };
    const enter = (e: MouseEvent) => {
      if (e.buttons) return;
      watch();
      follow(e);
      element.addEventListener('mousemove', follow);
      place.current = element.getBoundingClientRect();
      openSoon();
    };
    const leave = () => {
      unwatch();
      clear();
      element.removeEventListener('mousemove', follow);
      setOpen(false);
    };
    const leaveFocus = (e: MouseEvent) => {
      if (!isIn({ x: e.clientX, y: e.clientY }, element)) leave();
    };
    // The keyboard's focus of the element itself, not of a control inside it: a press that
    // focuses it (a click on a control inside) is the pointer's, which has its own hover
    const focused = (e: FocusEvent) => {
      if (e.target !== element || !focusVisible(element)) return;
      watch();
      win.addEventListener('mousemove', leaveFocus, true);
      pointer.current = null;
      openSoon();
    };
    const blurred = (e: FocusEvent) => {
      if (e.target === element) leave();
    };

    element.addEventListener('mouseenter', enter);
    element.addEventListener('mouseleave', leave);
    if (focus) {
      element.addEventListener('focusin', focused);
      element.addEventListener('focusout', blurred);
    }
    if (closeOnPress) element.addEventListener('mousedown', leave);
    return () => {
      unwatch();
      clear();
      element.removeEventListener('mousemove', follow);
      element.removeEventListener('mouseenter', enter);
      element.removeEventListener('mouseleave', leave);
      element.removeEventListener('focusin', focused);
      element.removeEventListener('focusout', blurred);
      element.removeEventListener('mousedown', leave);
    };
  }, [marker, focus, closeOnPress]);

  // WebKit tells an element that moves away under the pointer nothing of it, not even at the
  // pointer's next move
  useEffect(() => {
    const element = marker.current?.parentElement;
    if (!open || !element || !pointer.current) return;
    const win = ownerWindowOf(element);
    let frame = 0;
    const look = () => {
      const now = element.getBoundingClientRect();
      const [at, was] = [pointer.current, place.current];
      // What hangs out of the element is hovered with it: outside its box says nothing by itself
      const moved = now.left !== was?.left || now.top !== was.top;
      if (at && moved && !isIn(at, element)) setOpen(false);
      else frame = win.requestAnimationFrame(look);
    };
    frame = win.requestAnimationFrame(look);
    return () => win.cancelAnimationFrame(frame);
  }, [marker, open]);

  return open;
}

/**
 * The hover text of the (positioned) element it is rendered in. It listens to that element itself,
 * so an element without a hover text (most of the bits sheet's) renders nothing more than before.
 */
export function HoverHint({ kind, stateHint, hint, disabled = false, placement }: HoverHintProps) {
  const marker = useRef<HTMLSpanElement | null>(null);
  const open = useHoverOpen(marker, {
    kind:
      kind === 'both'
        ? () => (stateHint(marker.current?.parentElement ?? null) ? 'state' : 'help')
        : kind,
  });
  const text = open && !disabled ? hint() : null;

  return (
    <>
      <span ref={marker} hidden />
      {text && (
        <OpenHint
          kind={kind}
          text={text}
          stateHint={stateHint}
          placement={placement}
          anchor={marker.current?.parentElement}
        />
      )}
    </>
  );
}

function OpenHint({
  kind,
  text,
  stateHint,
  placement,
  anchor,
}: Pick<HoverHintProps, 'kind' | 'stateHint' | 'placement'> & {
  text: string;
  anchor?: HTMLElement | null;
}) {
  const enabled = useShowTooltips();
  const words = kind === 'both' && !enabled ? stateHint?.(anchor ?? null) : text;
  return words ? (
    <HintOverlay
      kind={kind === 'help' ? 'help' : 'state'}
      text={words}
      placement={placement}
      anchor={anchor}
    />
  ) : null;
}
