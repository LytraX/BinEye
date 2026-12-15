/** A page: where it is, its title and description, its body, and its headings at its right */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { Link, useNavigate } from 'react-router';
import { installAddress, type InstallPage } from '@shared/docs/address';
import type { Block } from '@shared/docs/body';
import { pageHeadings, type DocPage } from '@shared/docs/page';
import help from '@features/help/help.module.scss';
import { useStartActions } from '@features/welcome/use-start-actions';
import { PageNav } from '@ui/page-nav';
import { detectPlatform } from '@utils/system';
import { OsPlatforms } from '@utils/types';
import { categoryStyle } from './category-style';
import { DocsSearch } from './docs-search';
import { OpenExample } from './open-example';
import { Blocks, Run, NodeSymbol } from './page-body';
import text from './page-body.module.scss';
import styles from './doc-page.module.scss';

const ARTICLE = cc([help.content, text.content, styles.article]);

interface PageProps {
  page: DocPage;
  onChoose: (address: string) => void;
}

export function DocPageView({ page, onChoose }: PageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { openExample } = useStartActions();
  const { title, symbol, description, trail, category, kind } = page;
  const body = useMemo(() => readersSystemFirst(page, t('docs.yourSystem')), [page, t]);
  // One heading alone is no list to choose from
  const headings = useMemo(() => (kind === 'home' ? [] : pageHeadings(body)), [kind, body]);

  return (
    <div className={styles.columns}>
      <article className={ARTICLE} data-docs-kind={kind}>
        <header className={cc([!!category && styles.coloured])} style={categoryStyle(category)}>
          {trail.length > 0 && (
            <p className={styles.trail}>
              {trail.map(above => (
                <span key={above.address}>
                  <Link to={above.address}>{above.title}</Link>
                </span>
              ))}
            </p>
          )}
          <h1>
            {title}
            {symbol && (
              <>
                {' '}
                <NodeSymbol>{symbol}</NodeSymbol>
              </>
            )}
          </h1>
          <p className={styles.description}>
            <Run>{description}</Run>
          </p>
        </header>
        <OpenExample value={openExample}>
          {kind === 'home' ? (
            <DocsSearch large onChoose={onChoose}>
              <Blocks>{body}</Blocks>
            </DocsSearch>
          ) : (
            <Blocks>{body}</Blocks>
          )}
        </OpenExample>
      </article>
      {headings.length > 1 && (
        <div className={styles.headings}>
          <PageNav
            label={t('docs.onThisPage')}
            headings={headings}
            onJump={id => void navigate({ hash: id }, { replace: true })}
          />
        </div>
      )}
    </div>
  );
}

export function UnknownPage({
  address,
  home,
  onChoose,
}: {
  address: string;
  home: string;
  onChoose: (address: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.columns}>
      <article className={ARTICLE} data-docs-kind="unknown">
        <header>
          <h1>{t('docs.unknownTitle')}</h1>
          <p className={styles.description}>{t('docs.unknownText', { address })}</p>
        </header>
        <DocsSearch large onChoose={onChoose}>
          <p>
            <Link to={home}>{t('docs.firstPage')}</Link>
          </p>
        </DocsSearch>
      </article>
    </div>
  );
}

const INSTALL_OF: Partial<Record<string, InstallPage>> = {
  [OsPlatforms.Windows]: 'windows',
  [OsPlatforms.MacOS]: 'macos',
  [OsPlatforms.Linux]: 'linux',
  // A phone or a tablet has the app in its browser
  [OsPlatforms.Android]: 'pwa',
  [OsPlatforms.iOS]: 'pwa',
};

/** The first page and Install list the systems: the reader's own comes first, and says so */
function readersSystemFirst({ kind, section, address, body }: DocPage, note: string): Block[] {
  const own = INSTALL_OF[detectPlatform().os];
  if (!own || !(kind === 'home' || (kind === 'section' && section === 'install'))) return body;
  const language = address.split('/')[2];
  return body.map(block => {
    if (block.kind !== 'index') return block;
    const mine = block.items.find(item => item.address === installAddress(language as 'en', own));
    if (!mine) return block;
    return { ...block, items: [{ ...mine, note }, ...block.items.filter(item => item !== mine)] };
  });
}
