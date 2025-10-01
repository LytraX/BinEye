import { IconButton } from '@mui/joy';
import { PropsWithChildren } from 'react';

interface NumToolbarItemProps {
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
}

export function NumToolbarItem({ onClick, children }: PropsWithChildren<NumToolbarItemProps>) {
  return (
    <IconButton
      data-prevent-focus
      size="sm"
      sx={{ '--IconButton-size': '1.5rem' }}
      onClick={onClick}
    >
      {children}
    </IconButton>
  );
}
