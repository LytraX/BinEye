import React from 'react';
import { Box, Typography } from '@mui/joy';

interface LabelProps {
  ref?: React.Ref<HTMLDivElement>;
  label?: string;
  children?: React.ReactNode;
  active?: boolean;
  align?: 'left' | 'right';
}

export function Label({ ref, label, children, active = false, align = 'left' }: LabelProps) {
  return (
    <Box ref={ref}>
      <Typography
        level="body-sm"
        sx={{
          color: active ? 'text.primary' : 'text.tertiary',
          userSelect: 'none',
          textAlign: align,
        }}
      >
        {label ?? children}
      </Typography>
    </Box>
  );
}
