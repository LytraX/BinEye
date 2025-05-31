import { Box, BoxProps } from '@mui/joy';

export function ToolSurface(props: BoxProps) {
  return <Box sx={{ p: 1, ...props.sx }} {...props} />;
}
