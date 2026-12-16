/** In place of a help page whose text or view didn't load: what happened, and a button to try again */
import { useState } from 'react';
import { Button } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { reloadDocsPanel } from '@services/vscode/documentation';
import { isVSCode } from '@utils/system';
import styles from './help.module.scss';

export function LoadFailed() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);

  // The whole page loads again: a script or a stylesheet that failed once can stay failed for as
  // long as the page is open. The server is asked first, for without a connection the browser would
  // put its own error page in the app's place. In VS Code the extension loads it.
  const retry = () => {
    setAsking(true);
    if (isVSCode) {
      reloadDocsPanel();
      return;
    }
    fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(
      () => location.reload(),
      () => setAsking(false)
    );
  };

  return (
    <div className={styles.failed} role="alert">
      <p>{t('ui.help.loadFailed')}</p>
      <Button size="sm" variant="outlined" color="neutral" loading={asking} onClick={retry}>
        {t('ui.help.retry')}
      </Button>
    </div>
  );
}
