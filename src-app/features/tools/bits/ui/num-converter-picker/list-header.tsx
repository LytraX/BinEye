import { forwardRef } from 'react';
import { TypographyProps, Typography } from '@mui/joy';

export const ListHeader = forwardRef<HTMLDivElement, TypographyProps>((props, ref) => (
  <Typography
    ref={ref}
    level="title-sm"
    sx={{
      fontWeight: 'bold',
      fontSize: '0.75rem',
      px: 0.5,
      pt: 1,
    }}
    {...props}
  />
));
