import { PropsWithChildren } from 'react';
import { Box } from '@mui/joy';
import { DataAttributes } from '@utils/types';

interface NumContainerProps extends DataAttributes {
  isFocused: boolean;
  minWidth: number;
  continuesBorder?: boolean;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
}

export function NumContainer({
  isFocused,
  minWidth,
  continuesBorder = false,
  onMouseDown,
  children,
  ...dataAttrs
}: PropsWithChildren<NumContainerProps>) {
  return (
    <Box
      {...dataAttrs}
      onMouseDown={onMouseDown}
      sx={{
        flex: 1,
        minWidth,
        backgroundColor: isFocused ? '#000000' : 'transparent',
        borderRight: '1px solid var(--control-border-color)',
        '--bitnum-selected-bit-color': '#f9e65c',
        ':last-child': {
          borderRight: continuesBorder ? undefined : 0,
        },
      }}
    >
      {children}
    </Box>
  );
}
