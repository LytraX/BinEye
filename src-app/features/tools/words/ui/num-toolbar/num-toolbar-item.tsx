import { PropsWithChildren } from 'react';
import { IconButton } from '@mui/joy';
import { HoverHint } from '@ui/controls/hint-tooltip';
import cc from 'classcat';
import styles from './num-toolbar.module.scss';

interface NumToolbarItemProps {
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
  enhanceIconSize?: boolean;
  checked?: boolean;
  /** The hover text, made when it opens */
  hint?: () => string;
  /** `help` for a text that is the same for every number: hidden with *Show tooltips* off */
  hintKind?: 'help' | 'state';
  /** The button's accessible name */
  label?: string;
}

export function NumToolbarItem({
  onClick,
  children,
  enhanceIconSize,
  checked,
  hint,
  hintKind = 'state',
  label,
}: PropsWithChildren<NumToolbarItemProps>) {
  return (
    <IconButton
      data-prevent-focus
      size="sm"
      className={cc({ [styles.checked]: checked })}
      aria-label={label}
      sx={{
        '--IconButton-size': '1.5rem',
        '--joy-fontSize-sm': enhanceIconSize ? '0.9rem' : '0.7rem',
        '--block-padding': enhanceIconSize ? 0 : '3px',
        ...(hint && { position: 'relative' }),
        ...(enhanceIconSize && {
          '&& button': {
            paddingBlock: 0,
          },
        }),
      }}
      onClick={onClick}
    >
      {children}
      {hint && <HoverHint kind={hintKind} hint={hint} />}
    </IconButton>
  );
}
