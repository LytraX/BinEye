import React from 'react';
import { Box, Typography } from '@mui/joy';

interface LabelProps {
  ref?: React.Ref<HTMLDivElement>;
  label?: string;
  children?: React.ReactNode;
  active?: boolean;
}

export function Label({ ref, label, children, active = false }: LabelProps) {
  return (
    <Box ref={ref}>
      <Typography
        level="body-sm"
        sx={{
          color: active ? 'text.primary' : 'text.tertiary',
          userSelect: 'none',
        }}
      >
        {label ?? children}
      </Typography>
    </Box>
  );
}
