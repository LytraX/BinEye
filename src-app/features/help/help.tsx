/**
 * `/help` and everything under it (app-routes.tsx): the documentation's pages at
 * `/help/<language>/…`, the names its install notes had before (`/help/windows-install`), which lead
 * to their pages, and the app's own pages below. `/help/` is not under `/docs/` or `/downloads/`:
 * the server's rewrite and the service worker leave those alone, while `/help/...` deep links load
 * the app and work offline in the installed PWA.
 */
import { Suspense, type ComponentType } from 'react';
import { useLocation } from 'react-router';
import { helpTarget, type AppPage } from '@shared/docs/address';
import { Documentation } from './documentation';
import { HelpPage } from './help-page';
import { lazyPage } from './lazy-page';

/**
 * Pages whose text loads when they open. The license (NOTICE.md and LICENSE.txt) and the
 * third-party notices are linked from the settings' About
 */
const PAGES: Record<AppPage, ComponentType> = {
  'whats-new': lazyPage(() => import('./whats-new')),
  license: lazyPage(() => import('./license')),
  'third-party': lazyPage(() => import('./third-party')),
};

export function Help() {
  const { pathname } = useLocation();
  const target = helpTarget(pathname);
  if (target.kind !== 'app') {
    return (
      <Suspense fallback={null}>
        <Documentation />
      </Suspense>
    );
  }
  const Page = PAGES[target.page];
  return (
    <HelpPage wide={target.page === 'whats-new'}>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </HelpPage>
  );
}
