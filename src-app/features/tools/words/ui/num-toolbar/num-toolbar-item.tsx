import { PropsWithChildren } from 'react';
import { IconButton } from '@mui/joy';
import { HintOverlay, useHoverHint } from '@/words/ui/hint-tooltip';
import cc from 'classcat';
import styles from './num-toolbar.module.scss';

interface NumToolbarItemProps {
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
  enhanceIconSize?: boolean;
  checked?: boolean;
  /** The hover text, made when it opens */
  hint?: () => string;
  /** The button's accessible name */
  label?: string;
}

export function NumToolbarItem({
  onClick,
  children,
  enhanceIconSize,
  checked,
  hint,
  label,
}: PropsWithChildren<NumToolbarItemProps>) {
  const hover = useHoverHint(() => hint?.() ?? null, !hint);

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
      onMouseEnter={hint ? hover.onMouseEnter : undefined}
      onMouseLeave={hint ? hover.onMouseLeave : undefined}
    >
      {children}
      {hover.text && <HintOverlay text={hover.text} />}
    </IconButton>
  );
}
