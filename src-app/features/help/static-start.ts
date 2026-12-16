/**
 * The app's start over a static page of the documentation (docs/en/architecture/DOCS.md, "The static
 * pages"): the server sent the page's text in `#root`, where the app draws the same page. What that
 * takes is read first, so the first render replaces it whole, at the place the reader is at.
 */
import pkg from '@root/package.json';
import { helpTarget } from '@shared/docs/address';
import { STATIC_PAGE_ATTRIBUTE } from '@shared/docs/static-page';
import { keepPlace, presentPlaceKey } from '@features/docs/page-place';
import { startOverPage } from '@ui/start-loader/start-status';
import { readyDocPage } from './documentation';

/** The address of the static page in the app's element, or null: the app draws what there is */
export function staticPageIn(root: HTMLElement): string | null {
  const address = root.getAttribute(STATIC_PAGE_ATTRIBUTE);
  const target = helpTarget(location.pathname);
  return address && target.kind === 'page' && target.address === address ? address : null;
}

/** Resolves when the app can draw the page at its first render; rejects when a part didn't load */
export async function takeOverStaticPage(root: HTMLElement, address: string): Promise<void> {
  await readyDocPage(address);
  startOverPage();
  // The server's page has its own head. usePageHead puts back what it finds at its start, so the
  // app's title and description have to be there before it runs
  document.title = pkg.displayName;
  const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (description) description.content = pkg.description;
  const page = root.querySelector('[data-docs-page]');
  if (page) keepPlace(presentPlaceKey(address), page.scrollTop);
}
