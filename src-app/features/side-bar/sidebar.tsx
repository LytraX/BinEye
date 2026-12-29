import { Link, useLocation } from 'react-router';
import { Box, IconButton } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuBookOpen, LuSettings } from 'react-icons/lu';
import AppIcon from '@assets/appicon.svg?react';
import WordsIcon from '@assets/wordsicon.svg?react';
import BitsMixerIcon from '@assets/bitsmixericon.svg?react';
import cc from 'classcat';
import { docAddress } from '@shared/docs/address';
import { TOOL_ROUTES, toolOfPath, TOOLS, type Tool } from '@shared/domain/tools';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { AgentNotice } from '@features/agents/agent-notice';
import { UpdateNotice, updates } from '@features/updates';
import { SETTINGS_ROUTE, type SettingsLocationState } from '@features/settings/registry';
import { themeCssColor } from '@shared/theme/theme';

const TOOL_ICONS: Record<Tool, typeof WordsIcon> = { words: WordsIcon, bitsmixer: BitsMixerIcon };

/**
 * The app's sidebar (web, PWA, desktop): the index, the tools, and at its bottom the documentation
 * and the settings' gear, each selected while it shows, under the notices: the agents connected, and
 * a newer version when there is one.
 * Opening the settings remembers the page it was opened from, so Close comes back to it.
 */
export function SideBar() {
  const { t } = useTranslation();
  const location = useLocation();
  const inSettings =
    location.pathname === SETTINGS_ROUTE || location.pathname.startsWith(`${SETTINGS_ROUTE}/`);
  const inHelp = location.pathname.startsWith('/help');

  return (
    <Box
      sx={{
        backgroundColor: 'background.surface',
        p: 0.5,
        flexDirection: 'column',
        display: 'flex',
        justifyContent: 'space-between',
        '& a, & button': {
          color: 'text.secondary',
          // Hover and selection in one shape: the top-right and bottom-left corners rounded
          borderTopLeftRadius: 2,
          borderTopRightRadius: 16,
          borderBottomRightRadius: 2,
          borderBottomLeftRadius: 16,
          '&.home': {
            opacity: 0.8,
            '&:hover': {
              opacity: 1,
            },
          },
        },
        '& .active': {
          borderWidth: '1px',
          borderColor: themeCssColor('app.sideBar.chosenLine'),
          borderStyle: 'solid',
          color: themeCssColor('app.sideBar.chosenText'),
          backgroundColor: themeCssColor('app.sideBar.chosenGround'),
          borderTopRightRadius: 16,
          borderTopLeftRadius: 2,
          borderBottomLeftRadius: 16,
          borderBottomRightRadius: 2,
        },
        '& .active:hover': {
          backgroundColor: themeCssColor('app.sideBar.chosenGround'),
          opacity: 0.8,
        },
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <IconButton className="home" component={Link} to="/" aria-label={t('ui.startScreen.open')}>
          <AppIcon width={24} height={24} />
          <HoverHint kind="help" hint={() => t('ui.startScreen.open')} placement="right" />
        </IconButton>
        {TOOLS.map(tool => {
          const Icon = TOOL_ICONS[tool];
          const name = t(`tools.${tool}.name`);
          return (
            <IconButton
              key={tool}
              className={cc({ active: toolOfPath(location.pathname) === tool })}
              component={Link}
              to={TOOL_ROUTES[tool]}
              aria-label={name}
            >
              <Icon width={24} height={24} />
              <HoverHint kind="help" hint={() => name} placement="right" />
            </IconButton>
          );
        })}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <AgentNotice />
        {updates && <UpdateNotice updates={updates} />}
        <IconButton
          className={cc({ active: inHelp })}
          component={Link}
          to={docAddress('en')}
          aria-label={t('ui.help.open')}
          data-sidebar-help
        >
          <LuBookOpen size={20} />
        </IconButton>
        <IconButton
          className={cc({ active: inSettings })}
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
