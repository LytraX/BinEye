import { GlobalStyles } from '@mui/joy';

export function MenuTheme() {
  return (
    <GlobalStyles
      styles={{
        ':root': {
          '--menu-bg-primary': 'var(--joy-palette-background-surface)',
          '--menu-bg-hover': 'var(--joy-palette-neutral-plainHoverBg)',
          '--menu-text-primary': 'var(--joy-palette-neutral-plainColor)',
          '--menu-text-hover': 'var(--joy-palette-neutral-plainHoverColor)',
          '--menu-text-secondary': '#858585',
          '--menu-text-disabled': '#656565',
          '--menu-border': 'var(--joy-palette-neutral-outlinedBorder)',
          '--menu-border-radius': 'var(--joy-radius-sm)',
        },
      }}
    />
  );
}
