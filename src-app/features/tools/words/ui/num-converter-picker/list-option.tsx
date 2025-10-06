import { forwardRef } from 'react';
import { ChipProps, Chip } from '@mui/joy';

export const ListOption = forwardRef<HTMLDivElement, ChipProps>(({ sx, ...props }, ref) => (
  <Chip
    ref={ref}
    size="sm"
    sx={{
      fontSize: '0.675rem',
      lineHeight: '0.675rem',
      verticalAlign: 'middle',
      // alignItems: 'center',
      // display: 'inline-flex',
      minHeight: 'auto',
      maxWidth: 'initial',
      textAlign: 'center',
      borderRadius: 4,
      px: 0.6,
      // py: 0.2,
      pt: 0.3,
      pb: 0.2,
      // mr: 0.5,
      // mb: 0.5,
      '> button': {
        cursor: 'default',
      },
      ...sx,
    }}
    {...props}
  />
));
