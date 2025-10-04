import { Box, BoxProps } from '@mui/joy';

export function ControlSurface({ sx, ...rest }: BoxProps) {
  return (
    <Box
      {...rest}
      sx={{
        boxShadow: 'var(--joy-shadow-xs)',
        borderRadius: 'var(--joy-radius-sm)',
        border: '1px solid',
        borderColor: 'var(--joy-palette-neutral-outlinedBorder)',
        backgroundColor: 'var(--joy-palette-background-surface)',
        ...sx,
      }}
    />
  );
}
