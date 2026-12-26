/**
 * Agents: the folders an AI agent may use (agent-folders.ts), each to be read, or read and written,
 * and what concerns the open app (agents-use.tsx).
 * Desktop only: the folder dialog is the desktop host's, and only it has the agents' server
 */
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { LuBot, LuFolderPlus, LuX } from 'react-icons/lu';
import Box from '@mui/joy/Box';
import Button from '@mui/joy/Button';
import IconButton from '@mui/joy/IconButton';
import ToggleButtonGroup from '@mui/joy/ToggleButtonGroup';
import Typography from '@mui/joy/Typography';
import type { DesktopBindings } from '@shared/host/bindings';
import { QuietLine, SectionTitle, SettingGroup } from '@ui/settings-page';
import { isCppBackend, isLinux, isVSCode } from '@utils/system';
import {
  addAgentFolder,
  removeAgentFolder,
  setAgentFolderAccess,
  useAgentFolders,
  type FolderAccess,
} from './agent-folders';
import { AllowedAgents, hasAgentsHost, SetUpAgent, UseSwitch } from './agents-use';
import { registerSettingsSection } from './registry';

/** A path that wraps after its separators, the folders' names kept whole */
const breakable = (path: string) =>
  path.split(/(?<=[\\/])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));

const ACCESS: readonly FolderAccess[] = ['read', 'readWrite'];

async function chooseFolder(): Promise<void> {
  const { showFolderDialog } = window as Partial<DesktopBindings>;
  if (!showFolderDialog) return;
  const r = await showFolderDialog();
  if (r.success && r.path) addAgentFolder(r.path, !isLinux);
}

export function AgentsSection() {
  const { t } = useTranslation();
  const folders = useAgentFolders();
  return (
    <>
      <SectionTitle>{t('ui.settings.agents.title')}</SectionTitle>
      {hasAgentsHost() && <UseSwitch />}
      <SettingGroup title={t('ui.settings.agents.folders')}>
        <QuietLine>{t('ui.settings.agents.about')}</QuietLine>
        <Box
          component="ul"
          data-agent-folders
          sx={{ listStyle: 'none', p: 0, m: 0, mt: 2, display: 'grid', gap: 1 }}
        >
          {folders.map(folder => (
            <Box
              component="li"
              key={folder.path}
              data-agent-folder={folder.path}
              sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}
            >
              <Typography
                level="body-sm"
                sx={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'break-word' }}
              >
                {breakable(folder.path)}
              </Typography>
              {/* As the settings' other choices: Joy's toggle buttons, the chosen one filled */}
              <ToggleButtonGroup
                size="md"
                variant="outlined"
                color="neutral"
                aria-label={t('ui.settings.agents.access', { folder: folder.path })}
                value={folder.access}
                onChange={(_, v) =>
                  v !== null && setAgentFolderAccess(folder.path, v as FolderAccess)
                }
                sx={{
                  flexShrink: 0,
                  '& button': { fontWeight: 'md' },
                  '& button[aria-pressed="true"], & button[aria-pressed="true"]:hover': {
                    bgcolor: 'neutral.solidBg',
                    color: 'neutral.solidColor',
                    fontWeight: 'lg',
                  },
                }}
              >
                {ACCESS.map(access => (
                  <Button key={access} value={access}>
                    {t(`ui.settings.agents.${access}`)}
                  </Button>
                ))}
              </ToggleButtonGroup>
              <IconButton
                size="sm"
                variant="plain"
                color="neutral"
                aria-label={t('ui.settings.agents.remove', { folder: folder.path })}
                onClick={() => removeAgentFolder(folder.path)}
              >
                <LuX />
              </IconButton>
            </Box>
          ))}
        </Box>
        {folders.length === 0 && (
          <Box sx={{ mt: 1 }}>
            <QuietLine>{t('ui.settings.agents.none')}</QuietLine>
          </Box>
        )}
        <Button
          size="sm"
          variant="outlined"
          color="neutral"
          startDecorator={<LuFolderPlus />}
          sx={{ mt: 2 }}
          data-agent-folder-add
          onClick={() => void chooseFolder()}
        >
          {t('ui.settings.agents.add')}
        </Button>
      </SettingGroup>
      {hasAgentsHost() && (
        <>
          <SetUpAgent />
          <AllowedAgents />
        </>
      )}
    </>
  );
}

if (isCppBackend && !isVSCode)
  registerSettingsSection({
    id: 'agents',
    titleKey: 'ui.settings.agents.title',
    icon: LuBot,
    group: 'app',
    order: 1,
    load: () => Promise.resolve(AgentsSection),
  });
