import type { ComponentProps } from 'react';
import Divider from '@mui/joy/Divider';
import { HoverHint } from '@ui/controls/hint-tooltip';

export function SectionHeading({
  children,
  hint,
  fullRow = false,
  sx,
  ...props
}: ComponentProps<typeof Divider> & { hint?: () => string; fullRow?: boolean }) {
  return (
    <Divider
      {...props}
      sx={[
        {
          position: 'relative',
          my: 0.75,
          fontSize: '0.75rem',
          fontWeight: 600,
          color: 'text.secondary',
          ...(fullRow && { gridColumn: '1 / -1' }),
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
      {hint && <HoverHint kind="help" hint={hint} />}
    </Divider>
  );
}
