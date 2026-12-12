import { ChipProps, Chip } from '@mui/joy';

export function ListOption({ sx, ...props }: ChipProps) {
  return (
    <Chip
      size="sm"
      sx={{
        fontSize: '0.675rem',
        lineHeight: '0.675rem',
        verticalAlign: 'middle',
        minHeight: 'auto',
        maxWidth: 'initial',
        textAlign: 'center',
        borderRadius: 4,
        px: 0.6,
        pt: 0.3,
        pb: 0.2,
        '> button': {
          cursor: 'default',
        },
        ...sx,
      }}
      {...props}
    />
  );
}
