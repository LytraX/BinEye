import { TypographyProps, Typography } from '@mui/joy';

export function ListHeader(props: TypographyProps) {
  return (
    <Typography
      level="title-sm"
      sx={{
        fontWeight: 'bold',
        fontSize: '0.75rem',
        px: 0.5,
        pt: 1,
      }}
      {...props}
    />
  );
}
