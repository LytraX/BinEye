import { forwardRef } from 'react';
import { Chip, ChipProps } from '@mui/joy';

export const Option = forwardRef<HTMLDivElement, ChipProps>((props, ref) => (
  <Chip
    ref={ref}
    size="sm"
    sx={{
      fontSize: '0.675rem',
      lineHeight: '0.675rem',
      verticalAlign: 'middle',
      alignItems: 'center',
      display: 'inline-flex',
      minHeight: 'auto',
      cursor: 'default',
      borderRadius: 4,
      px: 0.6,
      // py: 0.2,
      pt: 0.3,
      pb: 0.2,
      mr: 0.5,
      mb: 0.5,
    }}
    {...props}
  />
));
