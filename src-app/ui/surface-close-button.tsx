import { useCallback, useEffect } from 'react';
import { Link } from 'react-router';
import { Box, IconButton, Typography } from '@mui/joy';
import { IoClose } from 'react-icons/io5';

interface SurfaceCloseButtonProps {
  onAction: () => void;
}

export function SurfaceCloseButton({ onAction }: SurfaceCloseButtonProps) {
  const handleEscapeKeyPress = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onAction();
      }
    },
    [onAction]
  );

  useEffect(() => {
    document.addEventListener('keydown', handleEscapeKeyPress);
    return () => {
      document.removeEventListener('keydown', handleEscapeKeyPress);
    };
  }, [handleEscapeKeyPress]);

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        position: 'fixed',
        top: 10,
        right: {
          xs: 10,
          sm: 20,
          md: 30,
          lg: 120,
          xl: 250,
        },
      }}
    >
      <IconButton component={Link} sx={{ fontSize: '1.5rem' }} to="/">
        <IoClose />
      </IconButton>
      <Typography level="body-xs" textColor="text.tertiary">
        ESC
      </Typography>
    </Box>
  );
}
