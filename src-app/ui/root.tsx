import { PropsWithChildren } from 'react';
import { Box } from '@mui/joy';

export function Root({ children }: PropsWithChildren) {
  return (
    <Box
      component="main"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        height: '100vh',
        width: '100vw',
        overflow: 'hidden',
      }}
    >
      {children}
    </Box>
  );
}
