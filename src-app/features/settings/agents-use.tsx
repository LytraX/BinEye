/**
 * Settings, Agents: what concerns the open app. The switch, the setup to paste into an agent, and
 * the agents the user always allows. Only in a build whose host serves agents
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuX } from 'react-icons/lu';
import Alert from '@mui/joy/Alert';
import Box from '@mui/joy/Box';
import IconButton from '@mui/joy/IconButton';
import Typography from '@mui/joy/Typography';
import type { DesktopBindings } from '@shared/host/bindings';
import {
  keepCopiedProgram,
  removeAllowedAgent,
  setAgentsOn,
  useAgentsOn,
  useAllowedAgents,
  useCopiedProgram,
} from '@features/agents/agent-settings';
import { CLAUDE_CODE_REMOVE, claudeCodeCommand, clientJson } from '@features/agents/setup-text';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { QuietLine, SettingGroup, SettingRow, SettingSwitch } from '@ui/settings-page';
import { isWindows } from '@utils/system';

export const hasAgentsHost = (): boolean => 'agentsReady' in window;

export function UseSwitch() {
  const { t } = useTranslation();
  const on = useAgentsOn();
  const label = t('ui.settings.agents.use');
  return (
    <SettingGroup>
      <SettingRow
        id="agents-use"
        label={label}
        hint={t('ui.settings.agents.useHint')}
        control={<SettingSwitch checked={on} label={label} onChange={setAgentsOn} />}
      />
    </SettingGroup>
  );
}

/** A text to paste elsewhere, whole, with its copy button */
function Setup({
  title,
  agent,
  text,
  onCopy,
}: {
  title: string;
  agent: string;
  text: string;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Box sx={{ mt: 2 }}>
      <Typography level="body-sm" sx={{ mb: 0.5 }}>
        {title}
      </Typography>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1,
          p: 1,
          pl: 1.5,
          borderRadius: 'sm',
          bgcolor: 'background.surface',
        }}
      >
        <Typography
          component="pre"
          level="body-sm"
          data-agent-setup
          sx={{
            flex: '1 1 0',
            minWidth: 0,
            m: 0,
            my: 0.5,
            fontFamily: 'code',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            userSelect: 'text',
          }}
        >
          {text}
        </Typography>
        <IconButton
          ref={button}
          size="sm"
          variant="plain"
          color="neutral"
          aria-label={t('ui.settings.agents.setup.copy', { agent })}
          onClick={() => {
            copy(button.current, text);
            onCopy();
          }}
        >
          <CopyIndicator>
            <LuCopy />
          </CopyIndicator>
        </IconButton>
      </Box>
    </Box>
  );
}

type SetupProgram = Awaited<ReturnType<NonNullable<DesktopBindings['agentsSetup']>>>;

export function SetUpAgent() {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<SetupProgram | null>(null);
  const copied = useCopiedProgram();
  // For as long as the page is open: copying one of the two leaves the other to copy
  const [copiedBefore] = useState(copied);
  useEffect(() => {
    void (window as Partial<DesktopBindings>).agentsSetup?.().then(setSetup);
  }, []);
  if (!setup?.success) return null;
  const { program, translocated } = setup;
  const keep = () => {
    keepCopiedProgram(program);
    // An agent set up with the switch off would be refused, with nothing here that says why
    setAgentsOn(true);
  };
  const moved = copiedBefore !== '' && copiedBefore !== program;
  const add = claudeCodeCommand(program, isWindows);
  return (
    <SettingGroup title={t('ui.settings.agents.setup.title')}>
      {translocated ? (
        <Alert color="warning" variant="soft" data-agent-translocated>
          {t('ui.settings.agents.setup.translocated')}
        </Alert>
      ) : (
        <>
          <QuietLine>{t('ui.settings.agents.setup.about')}</QuietLine>
          {copied !== '' && copied !== program && (
            <Alert color="warning" variant="soft" sx={{ mt: 2 }} data-agent-moved>
              {t('ui.settings.agents.setup.moved')}
            </Alert>
          )}
          <Setup
            title={t('ui.settings.agents.setup.claudeCode')}
            agent={t('ui.settings.agents.setup.agentClaudeCode')}
            text={moved ? `${CLAUDE_CODE_REMOVE}\n${add}` : add}
            onCopy={keep}
          />
          <Setup
            title={t('ui.settings.agents.setup.json')}
            agent={t('ui.settings.agents.setup.agentOther')}
            text={clientJson(program)}
            onCopy={keep}
          />
          <Box sx={{ mt: 2 }}>
            <QuietLine>
              {t('ui.settings.agents.setup.both', { command: CLAUDE_CODE_REMOVE })}
            </QuietLine>
          </Box>
        </>
      )}
    </SettingGroup>
  );
}

export function AllowedAgents() {
  const { t } = useTranslation();
  const names = useAllowedAgents();
  if (!names.length) return null;
  return (
    <SettingGroup title={t('ui.settings.agents.allowed')}>
      <QuietLine>{t('ui.settings.agents.allowedAbout')}</QuietLine>
      <Box
        component="ul"
        data-allowed-agents
        sx={{ listStyle: 'none', p: 0, m: 0, mt: 2, display: 'grid', gap: 1 }}
      >
        {names.map(name => (
          <Box component="li" key={name} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Typography
              level="body-sm"
              sx={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}
            >
              {name}
            </Typography>
            <IconButton
              size="sm"
              variant="plain"
              color="neutral"
              aria-label={t('ui.settings.agents.disallow', { name })}
              onClick={() => removeAllowedAgent(name)}
            >
              <LuX />
            </IconButton>
          </Box>
        ))}
      </Box>
    </SettingGroup>
  );
}
