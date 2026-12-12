import { Link as RouterLink } from 'react-router';
import { Button, Divider } from '@mui/joy';
import Markdown from 'marked-react';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { isMsStorePackage } from '@utils/system';
import { markdownLinkRenderer } from '@ui/markdown-links';
import toolWordsAbout from '@root/docs/en/app/tools/words/about.md?raw';
import appAbout from '@root/docs/en/app/about.md?raw';
import appLinksAll from '@root/docs/en/app/links-all.md?raw';
import appLinksMsPkg from '@root/docs/en/app/links-ms-pkg.md?raw';
import appSupport from '@root/docs/en/app/support.md?raw';
import pkg from '@root/package.json';
import styles from './welcome.module.scss';

export function Welcome() {
  return (
    <div className={styles.container}>
      <article>
        <h1>{pkg.displayName}</h1>
        <p className={styles.version}>{pkg.version}</p>
        <div className={styles.content}>
          <Markdown>{appAbout}</Markdown>
          <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
            {toolWordsAbout}
          </Markdown>
          <Button component={RouterLink} to={TOOL_ROUTES.words} variant="solid" color="primary">
            Open Words Tool
          </Button>
          <Divider sx={{ mt: 3 }} />
          <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
            {isMsStorePackage ? appLinksMsPkg : appLinksAll}
          </Markdown>
          <Divider sx={{ mt: 3 }} />
          <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
            {appSupport}
          </Markdown>
        </div>
      </article>
    </div>
  );
}
