/**
 * `/help/license`: NOTICE.md (Markdown), then the license (LICENSE.txt) as the plain text it is.
 * Rendered as Markdown, the license's indented lines would turn into code blocks. Both files are
 * bundled with each build, in a chunk that loads when the page opens
 */
import Markdown from 'marked-react';
import { useTranslation } from 'react-i18next';
import { markdownLinkRenderer } from '@ui/markdown-links';
import notice from '@root/NOTICE.md?raw';
import license from '@root/LICENSE.txt?raw';
import styles from './help.module.scss';

export default function License() {
  const { t } = useTranslation();
  return (
    <>
      <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
        {notice}
      </Markdown>
      <h2>{t('ui.help.license')}</h2>
      <pre className={styles.plainText}>{license}</pre>
    </>
  );
}
