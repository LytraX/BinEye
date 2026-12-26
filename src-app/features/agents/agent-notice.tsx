/** The agents that are connected, told quietly in every window, each with *Stop* */
import { useTranslation } from 'react-i18next';
import { LuBot } from 'react-icons/lu';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import { SidebarNotice } from '@features/side-bar/sidebar-notice';
import { stopAgent, useConnectedAgents } from './agent-connection';
import styles from './agent-notice.module.scss';

export function AgentNotice() {
  const { t } = useTranslation();
  const agents = useConnectedAgents(state => state.agents);
  if (!agents.length) return null;
  return (
    <SidebarNotice
      title={t('ui.agents.connected', { count: agents.length })}
      icon={<LuBot size={20} color="var(--joy-palette-primary-plainColor)" />}
      data-agent-notice={String(agents.length)}
    >
      {() => (
        <ul className={styles.agents}>
          {agents.map(({ session, name }) => (
            <li key={session} data-agent={name}>
              <span className={styles.name}>{name}</span>
              <FlatButton
                aria-label={t('ui.agents.stopNamed', { name })}
                onClick={() => stopAgent(session)}
              >
                {t('ui.agents.stop')}
              </FlatButton>
            </li>
          ))}
        </ul>
      )}
    </SidebarNotice>
  );
}
