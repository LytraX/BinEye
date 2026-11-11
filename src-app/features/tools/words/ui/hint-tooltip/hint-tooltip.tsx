import { CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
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

/**
 * The hover text of an element: its mouse handlers, and the text while it shows. The text is made
 * only while it shows (a float's exact value can have hundreds of digits), at each render then,
 * so it follows the value.
 */
export function useHoverHint(hint: () => string | null, disabled = false) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const onMouseEnter = useCallback(() => {
    clear();
    timer.current = setTimeout(() => setOpen(true), HINT_DELAY_MS);
  }, [clear]);

  const onMouseLeave = useCallback(() => {
    clear();
    setOpen(false);
  }, [clear]);

  useEffect(() => clear, [clear]);

  return { onMouseEnter, onMouseLeave, text: open && !disabled ? hint() : null };
}
