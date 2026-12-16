/**
 * The documentation's pages as HTML, for the web server to send with their text in them
 * (docs/en/architecture/DOCS.md, "The static pages"). scripts/docs/static-pages.mjs builds this
 * module for Node and writes the files; the app never loads it.
 */
import '..';
import { renderToStaticMarkup } from 'react-dom/server';
import { Route, Routes, StaticRouter } from 'react-router';
import CssBaseline from '@mui/joy/CssBaseline';
import { CssVarsProvider } from '@mui/joy/styles';
import { i18n } from '@i18n';
import { groups } from 'virtual:bineye-docs';
import type { DocPage } from '@shared/docs/page';
import { AnimationLayout } from '@ui/animation-layout';
import { AppLayout } from '@ui/app-layout';
import { appTheme } from '@ui/app-theme';
import { startOverPage } from '@ui/start-loader/start-status';
import { ForEverySystem } from '../doc-components';
import { DocsView } from '../docs-view';
import { pageHead, type PageHead } from '../page-head';
import body from '../page-body.module.scss';
import { readPage } from '../pages';
import { listsSystems } from '../readers-system';

/** Every page's address, in the order of the groups they load in */
export const addresses = Object.values(groups).flat();

/** A page drawn: its head, the markup of the app's element, and the styles that aren't in a file */
export interface StaticPage {
  page: DocPage;
  head: PageHead;
  html: string;
  styles: string[];
  /** For the page's own script (settle.ts) */
  ownSystem: { className: string; text: string } | null;
}

/** The theme's and the components' styles, which the app's library writes beside its elements */
const STYLE = /<style data-emotion="[^"]*">(.*?)<\/style>/gs;

/**
 * Nothing answers a press or a key until the app is there, so a control takes none. The search and
 * the buttons are the only ones; links work by themselves
 */
const controlsOff = (html: string) =>
  html.replace(/<button(?=[\s>])/g, '<button inert').replace(/ role="search"/g, '$& inert');

/** A value's own carriage return: a browser reads a plain one in HTML as a line's end */
const keepReturns = (html: string) => html.replace(/\r/g, '&#13;');

export async function drawStaticPage(address: string): Promise<StaticPage> {
  const page = await readPage(address);
  if (!page) throw new Error(`the documentation has no page at ${address}`);
  const t = i18n.t.bind(i18n);
  // As App has it: what differs would move when the app takes the page over
  const drawn = renderToStaticMarkup(
    <CssVarsProvider defaultMode="dark" theme={appTheme}>
      <CssBaseline />
      <ForEverySystem value>
        <StaticRouter location={address}>
          <Routes>
            <Route path="/" element={<AppLayout />}>
              <Route
                path="/help/*"
                element={
                  <AnimationLayout>
                    <DocsView />
                  </AnimationLayout>
                }
              />
            </Route>
          </Routes>
        </StaticRouter>
      </ForEverySystem>
    </CssVarsProvider>
  );
  const styles = [...drawn.matchAll(STYLE)].map(([, style]) => style);
  return {
    page,
    head: pageHead(page, t),
    html: keepReturns(controlsOff(drawn.replace(STYLE, ''))),
    styles,
    ownSystem: listsSystems(page) ? { className: body.note, text: t('docs.yourSystem') } : null,
  };
}

// Nothing fades in
startOverPage();
