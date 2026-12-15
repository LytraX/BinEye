/**
 * `/help/third-party`: THIRD-PARTY-NOTICES.txt, the software and data by others that BinEye
 * includes, as the plain text it is. The file is bundled with each build, in a chunk that loads
 * when the page opens
 */
import { useTranslation } from 'react-i18next';
import notices from '@root/THIRD-PARTY-NOTICES.txt?raw';
import styles from './help.module.scss';

export default function ThirdParty() {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t('ui.help.thirdParty')}</h1>
      <pre className={styles.plainText}>{notices}</pre>
    </>
  );
}
