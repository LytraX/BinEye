import type { ComponentProps } from 'react';
import Divider from '@mui/joy/Divider';
import { HoverHint } from '@ui/controls/hint-tooltip';

export function SectionHeading({
  children,
  hint,
  ...props
}: ComponentProps<typeof Divider> & { hint?: () => string }) {
  return (
    <Divider
      {...props}
      sx={{
        position: 'relative',
        my: 0.75,
        fontSize: '0.75rem',
        fontWeight: 600,
        color: 'text.secondary',
      }}
    >
      {children}
      {hint && <HoverHint hint={hint} />}
    </Divider>
  );
}
