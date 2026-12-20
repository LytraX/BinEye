/**
 * The start screen (docs/en/architecture/START_SCREEN.md): a new document of each kind, the app's
 * Open, the documentation, the recent documents, the examples, and what the app is and where to get it.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Markdown from 'marked-react';
import { LuBookOpen, LuFolderOpen } from 'react-icons/lu';
import { Link } from 'react-router';
import { docAddress } from '@shared/docs/address';
import { EXAMPLE_KINDS, toolOfKind } from '@features/examples';
import { isMsStorePackage } from '@utils/system';
import { markdownLinkRenderer } from '@ui/markdown-links';
import appLinksAll from '@root/docs/en/app/links-all.md?raw';
import appLinksMsPkg from '@root/docs/en/app/links-ms-pkg.md?raw';
import pkg from '@root/package.json';
import { ExamplesPicker } from './examples-picker';
import { accentStyle, toolIcon } from './kind-appearance';
import { RecentSection } from './recent-section';
import { useStartActions } from './use-start-actions';
import styles from './welcome.module.scss';

/** `notice`: what the launch has to say, over the page */
export function Welcome({ notice }: { notice?: ReactNode }) {
  const { t } = useTranslation();
  const { startNew, openExample, openFile } = useStartActions();

  return (
    <div className={styles.container}>
      <article className={styles.page}>
        {notice}
        <header className={styles.header}>
          <h1>
            {pkg.displayName} <span className={styles.version}>{pkg.version}</span>
          </h1>
          <p>{t('startScreen.tagline')}</p>
        </header>

        <section aria-labelledby="start-new">
          <div className={styles.sectionHead}>
            <h2 id="start-new">{t('startScreen.start')}</h2>
          </div>
          <div className={styles.tiles}>
            {EXAMPLE_KINDS.map(kind => {
              const Icon = toolIcon[toolOfKind(kind)];
              return (
                <button
                  key={kind}
                  type="button"
                  className={styles.tile}
                  style={accentStyle(kind)}
                  data-start-new={kind}
                  onClick={() => void startNew(kind)}
                >
                  <Icon className={styles.tileIcon} aria-hidden />
                  <span className={styles.title}>{t(`startScreen.kinds.${kind}.title`)}</span>
                  <span className={styles.line}>{t(`startScreen.kinds.${kind}.line`)}</span>
                </button>
              );
            })}
          </div>
          <div className={styles.more}>
            <button
              type="button"
              className={styles.openFile}
              data-start-open=""
              onClick={() => void openFile()}
            >
              <LuFolderOpen aria-hidden />
              {t('startScreen.openFile')}
            </button>
            <Link className={styles.openFile} to={docAddress('en')} data-start-help="">
              <LuBookOpen aria-hidden />
              {t('ui.help.open')}
            </Link>
          </div>
        </section>

        <RecentSection />

        <ExamplesPicker onOpen={example => void openExample(example)} />

        <footer className={styles.footer}>
          <section aria-labelledby="start-about">
            <h2 id="start-about">{t('startScreen.about')}</h2>
            <Markdown>{t('startScreen.aboutText')}</Markdown>
          </section>
          <section aria-labelledby="start-downloads">
            <h2 id="start-downloads">{t('startScreen.downloads')}</h2>
            <div className={styles.links}>
              <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
                {isMsStorePackage ? appLinksMsPkg : appLinksAll}
              </Markdown>
            </div>
          </section>
          <section aria-labelledby="start-support">
            <h2 id="start-support">{t('startScreen.support')}</h2>
            <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
              {t('startScreen.supportText')}
            </Markdown>
          </section>
        </footer>
      </article>
    </div>
  );
}
