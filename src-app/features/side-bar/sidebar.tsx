import { Link, useLocation } from 'react-router';
import { Box, IconButton } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuSettings } from 'react-icons/lu';
import AppIcon from '@assets/appicon.svg?react';
import WordsIcon from '@assets/wordsicon.svg?react';
import BitsMixerIcon from '@assets/bitsmixericon.svg?react';
import cc from 'classcat';
import { SETTINGS_ROUTE, type SettingsLocationState } from '@features/settings/registry';

/**
 * The app's sidebar (web, PWA, desktop): the index, the tools, and at its bottom the settings'
 * gear, selected while the settings show. Opening the settings remembers the page it was opened
 * from, so Close comes back to it.
 */
export function SideBar() {
  const { t } = useTranslation();
  const location = useLocation();
  const inSettings =
    location.pathname === SETTINGS_ROUTE || location.pathname.startsWith(`${SETTINGS_ROUTE}/`);

  return (
    <Box
      sx={{
        backgroundColor: 'background.surface',
        p: 0.5,
        flexDirection: 'column',
        display: 'flex',
        justifyContent: 'space-between',
        '& a': {
          color: 'text.secondary',
          // Hover and selection in one shape: the top-right and bottom-left corners rounded
          borderTopLeftRadius: 2,
          borderTopRightRadius: 16,
          borderBottomRightRadius: 2,
          borderBottomLeftRadius: 16,
          // The gear: as discreet as the home icon, the tool icons' size
          '&.settings:not(.active)': {
            opacity: 0.8,
            '&:hover': {
              opacity: 1,
            },
          },
          '&.home': {
            opacity: 0.8,
            '&:hover': {
              opacity: 1,
            },
          },
        },
        '& .active': {
          borderWidth: '1px',
          borderColor: '#284497bd',
          borderStyle: 'solid',
          color: '#ffca00',
          backgroundColor: 'midnightblue',
          borderTopRightRadius: 16,
          borderTopLeftRadius: 2,
          borderBottomLeftRadius: 16,
          borderBottomRightRadius: 2,
        },
        '& .active:hover': {
          backgroundColor: 'midnightblue',
          opacity: 0.8,
        },
        // The gear is a thin line icon, not a coloured tile: the full fill would show around it as
        // a solid block, so its selection is the same frame with a light fill of the same navy
        '& .settings.active, & .settings.active:hover': {
          backgroundColor: 'rgba(25, 25, 112, 0.2)',
          color: '#f2dc8c',
          opacity: 1,
        },
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <IconButton className="home" component={Link} to="/">
          <AppIcon width={24} height={24} aria-label="About the app" />
        </IconButton>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/words') })}
          component={Link}
          to="/tools/words"
        >
          <WordsIcon width={24} height={24} aria-label="Words" />
        </IconButton>
        <IconButton
          className={cc({ active: location.pathname.endsWith('tools/bitsmixer') })}
          component={Link}
          to="/tools/bitsmixer"
        >
          <BitsMixerIcon width={24} height={24} aria-label="BitsMixer" />
        </IconButton>
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <IconButton
          className={cc({ settings: true, active: inSettings })}
          component={Link}
          to={SETTINGS_ROUTE}
          // From a page of the app; while the settings show, the gear opens nothing new
          state={
            inSettings
              ? location.state
              : ({ from: location.pathname } satisfies SettingsLocationState)
          }
          replace={inSettings}
          aria-label={t('ui.settings.open')}
          data-sidebar-settings
        >
          <LuSettings size={20} />
        </IconButton>
      </Box>
    </Box>
  );
}
