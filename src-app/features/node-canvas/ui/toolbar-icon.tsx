/**
 * An icon button of a sheet's toolbar (a panel's toggle, its search) with its hover text, shown on
 * hover and keyboard focus, filled while what it opens is open, as the toolbar's toggles are while
 * on.
 */
import type { ComponentProps, ReactNode } from 'react';
import { IconButton } from '@mui/joy';
import type { Theme } from '@mui/joy/styles';
import { HoverHint } from '@ui/controls/hint-tooltip';

/** The toggles' width: narrow, so the row fits a narrow canvas */
const ICON = { position: 'relative', minWidth: 28, width: 28 } as const;

/** Joy's look of a pressed outlined button, what its toggle group gives one that's on */
const on = (theme: Theme) => ({
  ...ICON,
  '&, &:hover': theme.variants.outlinedActive?.primary,
});

export function ToolbarIcon({
  label,
  hint = label,
  shown = false,
  children,
  ...rest
}: {
  label: string;
  /** The hover's text, when it says more than the label */
  hint?: string;
  shown?: boolean;
  children: ReactNode;
} & ComponentProps<typeof IconButton>) {
  return (
    <IconButton
      aria-label={label}
      sx={shown ? on : ICON}
      data-toolbar-shown={shown || undefined}
      {...rest}
    >
      {children}
      <HoverHint kind="help" hint={() => hint} />
    </IconButton>
  );
}
