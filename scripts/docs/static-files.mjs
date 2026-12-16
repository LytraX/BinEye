/** Where the static pages are in a web server's files (docs/en/architecture/DOCS.md, "The static pages") */

/** The folder src-app/public/.htaccess takes a page from; no address of the app is in it */
export const PAGES_FOLDER = 'help-pages';

/** The file of the page at `address` (`/help/en/install`), from the site's root */
export function pageFile(address) {
  const [, inside] = /^\/help\/([a-z0-9][a-z0-9/-]*?)\/?$/.exec(address) ?? [];
  if (!inside) throw new Error(`${address} is no address of the documentation`);
  return `${PAGES_FOLDER}/${inside}.html`;
}

/** The addresses in a sitemap, or null when the text isn't one */
export function sitemapAddresses(text) {
  if (!text.includes('<urlset')) return null;
  return [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
}
