import React, { CSSProperties, useContext, useEffect, useRef, useState } from 'react';
import { Tooltip, TooltipProps } from '@mui/joy';
import { HintLayer } from '@ui/layers';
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

/** The pause before a hover text shows (Joy's own default) */
export const HINT_DELAY_MS = 100;

const OVERLAY_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
};

interface HintOverlayProps {
  text: string;
  anchor?: HTMLElement | null;
  placement?: TooltipProps['placement'];
  /** Where the anchor is in its positioned parent (default: all of it) */
  style?: CSSProperties;
}

/**
 * A hover text, open: a Joy tooltip on an anchor laid over its (positioned) parent. It is mounted
 * only while the text shows, so the element it describes has no tooltip of its own to render
 * with every change of its value. It shows in the window its anchor is in.
 */
export function HintOverlay({ text, placement = 'top', style, anchor }: HintOverlayProps) {
  const layer = useContext(HintLayer);
  const ownerDoc = useOwnerDocument();
  const container = (anchor ? ownerDocumentOf(anchor) : ownerDoc).body;
  return (
    <Tooltip
      open
      size="sm"
      variant="outlined"
      placement={placement}
      sx={{ ...HINT_TOOLTIP_SX, zIndex: layer }}
      title={text}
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

interface HoverHintProps {
  /** The text, made only while it shows (at each render then, so it follows the value) */
  hint: () => string | null;
  disabled?: boolean;
  placement?: TooltipProps['placement'];
}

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
 * window's blur, or a press on it. The listening is on that element itself, so it adds nothing to
 * its render
 */
export function useHoverOpen(
  marker: React.RefObject<HTMLElement | null>,
  { focus = false, closeOnPress = false }: { focus?: boolean; closeOnPress?: boolean } = {}
): boolean {
  const [open, setOpen] = useState(false);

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
    const enter = () => {
      clear();
      timer = setTimeout(() => setOpen(true), HINT_DELAY_MS);
    };
    const leave = () => {
      clear();
      setOpen(false);
    };
    // The keyboard's focus of the element itself, not of a control inside it: a press that
    // focuses it (a click on a control inside) is the pointer's, which has its own hover
    const focused = (e: FocusEvent) => {
      if (e.target === element && focusVisible(element)) enter();
    };
    const blurred = (e: FocusEvent) => {
      if (e.target === element) leave();
    };

    const win = ownerWindowOf(element);

    element.addEventListener('mouseenter', enter);
    element.addEventListener('mouseleave', leave);
    // WebKit on macOS tells a window without the focus nothing of the pointer leaving it
    win.addEventListener('blur', leave);
    if (focus) {
      element.addEventListener('focusin', focused);
      element.addEventListener('focusout', blurred);
    }
    if (closeOnPress) element.addEventListener('mousedown', leave);

    return () => {
      clear();
      element.removeEventListener('mouseenter', enter);
      element.removeEventListener('mouseleave', leave);
      win.removeEventListener('blur', leave);
      element.removeEventListener('focusin', focused);
      element.removeEventListener('focusout', blurred);
      element.removeEventListener('mousedown', leave);
    };
  }, [marker, focus, closeOnPress]);

  return open;
}

/**
 * The hover text of the (positioned) element it is rendered in. It listens to that element itself,
 * so an element without a hover text (most of the bits sheet's) renders nothing more than before.
 */
export function HoverHint({ hint, disabled = false, placement }: HoverHintProps) {
  const marker = useRef<HTMLSpanElement | null>(null);
  const open = useHoverOpen(marker);
  const text = open && !disabled ? hint() : null;

  return (
    <>
      <span ref={marker} hidden />
      {text && (
        <HintOverlay text={text} placement={placement} anchor={marker.current?.parentElement} />
      )}
    </>
  );
}
