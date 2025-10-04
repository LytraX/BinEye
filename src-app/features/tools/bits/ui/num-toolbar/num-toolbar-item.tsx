import { PropsWithChildren } from 'react';
import { IconButton } from '@mui/joy';
import cc from 'classcat';
import styles from './num-toolbar.module.scss';

interface NumToolbarItemProps {
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
  enhanceIconSize?: boolean;
  checked?: boolean;
}

export function NumToolbarItem({
  onClick,
  children,
  enhanceIconSize,
  checked,
}: PropsWithChildren<NumToolbarItemProps>) {
  return (
    <IconButton
      data-prevent-focus
      size="sm"
      className={cc({ [styles.checked]: checked })}
      sx={{
        '--IconButton-size': '1.5rem',
        '--joy-fontSize-sm': enhanceIconSize ? '0.9rem' : '0.7rem',
        '--block-padding': enhanceIconSize ? 0 : '3px',
        ...(enhanceIconSize && {
          '&& button': {
            paddingBlock: 0,
          },
        }),
      }}
      onClick={onClick}
    >
      {children}
    </IconButton>
  );
}
