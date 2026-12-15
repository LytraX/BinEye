/**
 * The documentation at `/help/<language>/…` (docs/en/architecture/DOCS.md): the contents at the
 * left with the search over them, the open page, and its headings at its right. A narrow window has
 * no room for the headings first, then for the contents, which a button brings over the page.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuMenu, LuX } from 'react-icons/lu';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { docAddress, helpTarget, type DocLanguage } from '@shared/docs/address';
import { isTypingTarget } from '@utils/typing-target';
import { ContentsTree } from './contents-tree';
import { DocsSearch } from './docs-search';
import { DocPageView, UnknownPage } from './doc-page';
import { useDocPage } from './pages';
import { usePagePlace } from './use-page-place';
import styles from './docs-view.module.scss';

export function DocsView() {
  const { pathname, hash } = useLocation();
  const target = helpTarget(pathname);
  if (target.kind === 'moved') return <Navigate to={target.address + hash} replace />;
  if (target.kind === 'app') return null;
  return <Docs language={target.language} address={target.address} />;
}

function Docs({ language, address }: { language: DocLanguage; address: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const state = useDocPage(address);
  const page = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const contentsButton = useRef<HTMLButtonElement>(null);
  // The contents over the page, in a narrow window
  const [drawer, setDrawer] = useState(false);

  const shown = state.kind === 'page' ? state.page : null;
  usePagePlace(page, shown ? address : null);

  const title = shown?.title ?? (state.kind === 'unknown' ? t('docs.unknownTitle') : null);
  useWindowTitle(
    title && (shown?.kind === 'home' ? t('docs.homeWindowTitle') : t('docs.windowTitle', { title }))
  );

  const closeDrawer = useCallback(() => setDrawer(false), []);
  useEffect(closeDrawer, [pathname, closeDrawer]);

  // `/` goes to the search from anywhere but a text field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      setDrawer(true);
      // The drawer has to show before its field can take the focus
      requestAnimationFrame(() => {
        searchBox.current?.focus();
        searchBox.current?.select();
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const focusPage = () => page.current?.focus({ preventScroll: true });
  const go = (to: string) => {
    closeDrawer();
    void navigate(to);
    focusPage();
  };
  const leaveSearch = () => {
    closeDrawer();
    focusPage();
  };

  return (
    <div className={styles.docs}>
      <div className={styles.columns}>
        <div className={styles.bar}>
          <button
            ref={contentsButton}
            type="button"
            className={styles.barButton}
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
          >
            <LuMenu aria-hidden />
            {t('docs.openContents')}
          </button>
        </div>
        {drawer && <div className={styles.shade} onClick={closeDrawer} aria-hidden />}
        <aside
          className={cc([styles.contents, drawer && styles.open])}
          aria-label={t('docs.contents')}
          onKeyDown={e => {
            if (e.key !== 'Escape' || !drawer || e.defaultPrevented) return;
            closeDrawer();
            contentsButton.current?.focus();
          }}
        >
          <div className={styles.contentsHead}>
            <Link
              to={docAddress(language)}
              aria-current={shown?.kind === 'home' ? 'page' : undefined}
            >
              {t('docs.page.home.title')}
            </Link>
            <button
              type="button"
              className={styles.close}
              aria-label={t('docs.closeContents')}
              onClick={closeDrawer}
            >
              <LuX aria-hidden />
            </button>
          </div>
          <DocsSearch inputRef={searchBox} onChoose={go} onLeave={leaveSearch} hint="/">
            <ContentsTree address={address} />
          </DocsSearch>
        </aside>
        <main ref={page} className={styles.page} tabIndex={-1} data-page-scroller data-docs-page>
          {state.kind === 'page' && <DocPageView key={address} page={state.page} onChoose={go} />}
          {state.kind === 'unknown' && (
            <UnknownPage address={pathname} home={docAddress(language)} onChoose={go} />
          )}
          {state.kind === 'loading' && <p className={styles.message}>{t('docs.loading')}</p>}
          {state.kind === 'failed' && (
            <div className={styles.message} role="alert">
              <p>{t('docs.loadFailed')}</p>
              <button type="button" className={styles.barButton} onClick={state.retry}>
                {t('docs.retry')}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/** The window's title while the documentation shows; the app's own comes back when it's left */
function useWindowTitle(title: string | null) {
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}
