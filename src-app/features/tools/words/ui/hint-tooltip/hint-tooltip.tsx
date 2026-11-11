import { ReactElement, useState } from 'react';
import { Tooltip, TooltipProps } from '@mui/joy';

/** The bits sheet's hover texts: small, several lines, and long numbers wrap */
export const HINT_TOOLTIP_SX = {
  maxWidth: 440,
  whiteSpace: 'pre-line',
  overflowWrap: 'anywhere',
} as const;

interface HintTooltipProps {
  /** The text, made when the tooltip opens (null: none) */
  hint: () => string | null;
  disabled?: boolean;
  placement?: TooltipProps['placement'];
  children: ReactElement;
}

/**
 * A tooltip whose text is made when it opens, not at each render: a float's exact value can have
 * hundreds of digits
 */
export function HintTooltip({ hint, disabled, placement = 'top', children }: HintTooltipProps) {
  const [text, setText] = useState<string | null>(null);

  return (
    <Tooltip
      size="sm"
      variant="outlined"
      placement={placement}
      sx={HINT_TOOLTIP_SX}
      open={text !== null && !disabled}
      title={text ?? ''}
      disableHoverListener={disabled}
      disableFocusListener
      disableTouchListener
      onOpen={() => setText(hint())}
      onClose={() => setText(null)}
    >
      {children}
    </Tooltip>
  );
}
