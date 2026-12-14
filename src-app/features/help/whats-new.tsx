/**
 * `/help/whats-new`: the released versions of CHANGELOG.md, newest first, with the versions beside
 * them. The file is bundled with each build, in a chunk that loads when the page opens
 */
import Markdown from 'marked-react';
import { useTranslation } from 'react-i18next';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { PageNav, type NavHeading } from '@ui/page-nav';
import changelog from '@root/CHANGELOG.md?raw';
import { releasedChanges } from './released-changes';
import styles from './whats-new.module.scss';

const VERSIONS = releasedChanges(changelog);
const HEADINGS: NavHeading[] = VERSIONS.map(({ id, name, parts }) => ({
  id,
  text: name,
  headings: parts.map(part => ({ id: part.id, text: part.title })),
}));

function Text({ children }: { children: string }) {
  return (
    <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
      {children}
    </Markdown>
  );
}

export default function WhatsNew() {
  const { t } = useTranslation();
  return (
    <div className={styles.page}>
      <div className={styles.changes}>
        <h1>What’s new in BinEye</h1>
        {VERSIONS.map(version => (
          <section key={version.id}>
            <h2 id={version.id}>{version.title}</h2>
            <Text>{version.text}</Text>
            {version.parts.map(part => (
              <section key={part.id}>
                <h3 id={part.id}>{part.title}</h3>
                <Text>{part.text}</Text>
              </section>
            ))}
          </section>
        ))}
      </div>
      <PageNav label={t('ui.help.versions')} headings={HEADINGS} />
    </div>
  );
}
