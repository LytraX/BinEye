import { lazy, Suspense, type ComponentType } from 'react';
import { Button } from '@mui/joy';
import { CgArrowLeft } from 'react-icons/cg';
import Markdown from 'marked-react';
import { useNavigate, useNavigationType, useParams } from 'react-router';
import { markdownLinkRenderer } from '@ui/markdown-links';
import windowsInstall from '@root/docs/en/setup/windows-install.md?raw';
import macosInstall from '@root/docs/en/setup/macos-install.md?raw';
import linuxInstall from '@root/docs/en/setup/linux-install.md?raw';
import pwaInstall from '@root/docs/en/setup/pwa-install.md?raw';
import vscodeInstall from '@root/docs/en/setup/vscode-install.md?raw';
import styles from './help.module.scss';

/**
 * The install notes (docs/en/setup/*-install.md), imported into the app and rendered here - not
 * static pages on the site - and the pages of lazyPages. The route is `/help/:page`
 * (app-routes.tsx); an install page's name is the platform (`macos`) or the full file name
 * (`macos-install`) - the welcome screen links the full names, which read like the files they are. `/help/` is not under `/docs/` or
 * `/downloads/`: the server's rewrite and the service worker leave those alone, while `/help/...`
 * deep links load the app and work offline in the installed PWA.
 */
const helpPages: Record<string, string> = {
  windows: windowsInstall,
  macos: macosInstall,
  linux: linuxInstall,
  pwa: pwaInstall,
  vscode: vscodeInstall,
};

/**
 * Pages whose text loads when they open. The license (NOTICE.md and LICENSE.txt) and the
 * third-party notices are linked from the settings' About
 */
const lazyPages: Record<string, ComponentType> = {
  'whats-new': lazy(() => import('./whats-new')),
  license: lazy(() => import('./license')),
  'third-party': lazy(() => import('./third-party')),
};

/** Pages as wide as the start screen: a long text with a page nav beside it */
const widePages = new Set(['whats-new']);

export function Help() {
  const { page } = useParams();
  const navigate = useNavigate();
  // string, not the NavigationType union: the lint rule wants no enum-style comparison
  const navigationType: string = useNavigationType();

  const name = page?.toLowerCase().replace(/-install$/, '') ?? '';
  const markdown = helpPages[name];
  const LazyPage = lazyPages[name];

  // Back to where the user came from. A fresh load has nothing to go back to - navigationType is
  // POP for it (a deep link on the web, the app's start in the VS Code MemoryRouter) - and goes
  // to the welcome screen instead
  const goBack = () => (navigationType === 'POP' ? navigate('/') : navigate(-1));

  return (
    <div className={styles.container} data-page-scroller>
      <article className={widePages.has(name) ? styles.wide : undefined}>
        <Button
          size="sm"
          variant="plain"
          color="neutral"
          startDecorator={<CgArrowLeft />}
          onClick={goBack}
          sx={{ mb: 1, px: 0.5, color: 'var(--joy-palette-text-tertiary)' }}
        >
          Back
        </Button>
        <div className={styles.content}>
          {LazyPage ? (
            <Suspense fallback={null}>
              <LazyPage />
            </Suspense>
          ) : markdown ? (
            <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
              {markdown}
            </Markdown>
          ) : (
            // A small not-found with the Back button above (rather than silently redirecting,
            // so a wrong link in a doc is visible and the user decides where to go)
            <>
              <h1>Page not found</h1>
              <p>{`There is no help page called "${page}".`}</p>
            </>
          )}
        </div>
      </article>
    </div>
  );
}
