/** A page of the help on its own: a text with a Back button over it */
import type { ReactNode } from 'react';
import { Button } from '@mui/joy';
import { CgArrowLeft } from 'react-icons/cg';
import { useNavigate, useNavigationType } from 'react-router';
import { useTranslation } from 'react-i18next';
import { HELP_ROOT } from '@shared/docs/address';
import { isVSCode } from '@utils/system';
import styles from './help.module.scss';

/** `wide`: as wide as the start screen, for a long text with a page nav beside it */
export function HelpPage({ wide, children }: { wide?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // string, not the NavigationType union: the lint rule wants no enum-style comparison
  const navigationType: string = useNavigationType();

  // Back to where the user came from. A fresh load has nothing to go back to - navigationType is
  // POP for it (a deep link on the web, the app's start in the VS Code MemoryRouter) - and goes
  // to the welcome screen instead, or to the documentation's first page where that is all there is
  const home = isVSCode ? HELP_ROOT : '/';
  const goBack = () => (navigationType === 'POP' ? navigate(home) : navigate(-1));

  return (
    <div className={styles.container} data-page-scroller>
      <article className={wide ? styles.wide : undefined}>
        <Button
          size="sm"
          variant="plain"
          color="neutral"
          startDecorator={<CgArrowLeft />}
          onClick={goBack}
          sx={{ mb: 1, px: 0.5, color: 'var(--joy-palette-text-tertiary)' }}
        >
          {t('ui.help.back')}
        </Button>
        <div className={styles.content}>{children}</div>
      </article>
    </div>
  );
}
