import { PropsWithChildren } from 'react';
import { Box } from '@mui/joy';

interface NumContainerProps {
  isFocused: boolean;
  minWidth: number;
  continuesBorder?: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
}

export function NumContainer({
  isFocused,
  minWidth,
  continuesBorder = false,
  onMouseDown,
  children,
}: PropsWithChildren<NumContainerProps>) {
  return (
    <Box
      onMouseDown={onMouseDown}
      sx={{
        flex: 1,
        minWidth,
        backgroundColor: isFocused ? '#000000' : 'transparent',
        borderRight: '1px solid var(--control-border-color)',
        '--bitnum-selected-bit-color': isFocused
          ? '#b5a21a' // '#51b51a'
          : 'rgb(181 155 26 / 75%)', // 'rgb(78 181 26 / 70%)',
        ':last-child': {
          borderRight: continuesBorder ? undefined : 0,
        },
      }}
    >
      {children}
    </Box>
  );
}
