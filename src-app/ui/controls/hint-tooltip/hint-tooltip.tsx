import { CSSProperties, useEffect, useRef, useState } from 'react';
import { Tooltip, TooltipProps } from '@mui/joy';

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
const HINT_DELAY_MS = 100;

const OVERLAY_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
};

interface HintOverlayProps {
  text: string;
  placement?: TooltipProps['placement'];
  /** Where the anchor is in its positioned parent (default: all of it) */
  style?: CSSProperties;
}

/**
 * A hover text, open: a Joy tooltip on an anchor laid over its (positioned) parent. It is mounted
 * only while the text shows, so the element it describes has no tooltip of its own to render
 * with every change of its value.
 */
export function HintOverlay({ text, placement = 'top', style }: HintOverlayProps) {
  return (
    <Tooltip
      open
      size="sm"
      variant="outlined"
      placement={placement}
      sx={HINT_TOOLTIP_SX}
      title={text}
      disableHoverListener
      disableFocusListener
      disableTouchListener
    >
      <span style={style ? { ...OVERLAY_STYLE, ...style } : OVERLAY_STYLE} aria-hidden />
    </Tooltip>
  );
}

interface HoverHintProps {
  /** The text, made only while it shows (at each render then, so it follows the value) */
  hint: () => string | null;
  disabled?: boolean;
  placement?: TooltipProps['placement'];
}

/**
 * The hover text of the (positioned) element it is rendered in. It listens to that element itself,
 * so an element without a hover text (most of the bits sheet's) renders nothing more than before.
 */
export function HoverHint({ hint, disabled = false, placement }: HoverHintProps) {
  const [open, setOpen] = useState(false);
  const marker = useRef<HTMLSpanElement | null>(null);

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

    element.addEventListener('mouseenter', enter);
    element.addEventListener('mouseleave', leave);

    return () => {
      clear();
      element.removeEventListener('mouseenter', enter);
      element.removeEventListener('mouseleave', leave);
    };
  }, []);

  const text = open && !disabled ? hint() : null;

  return (
    <>
      <span ref={marker} hidden />
      {text && <HintOverlay text={text} placement={placement} />}
    </>
  );
}
