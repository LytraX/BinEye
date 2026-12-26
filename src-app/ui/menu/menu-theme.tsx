import { GlobalStyles } from '@mui/joy';
import { themeCssColor } from '@shared/theme/theme';

export function MenuTheme() {
  return (
    <GlobalStyles
      styles={{
        ':root': {
          '--menu-bg-primary': 'var(--joy-palette-background-surface)',
          '--menu-bg-hover': 'var(--joy-palette-neutral-plainHoverBg)',
          '--menu-text-primary': 'var(--joy-palette-neutral-plainColor)',
          '--menu-text-hover': 'var(--joy-palette-neutral-plainHoverColor)',
          '--menu-text-secondary': themeCssColor('app.menu.secondaryText'),
          '--menu-text-disabled': themeCssColor('app.menu.disabledText'),
          '--menu-border': 'var(--joy-palette-neutral-outlinedBorder)',
          '--menu-border-radius': 'var(--joy-radius-sm)',
        },
      }}
    />
  );
}
