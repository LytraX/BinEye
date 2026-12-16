#!/usr/bin/env node
// Before a deploy: a page of the documentation that the site has and this version doesn't. A deploy
// can't delete a file on the server, so the page's is replaced by an empty one, which the server's
// rules pass by (src-app/public/.htaccess): the app answers there and says there is no such page.
// What the site has is what its sitemap lists.
//
//   node scripts/docs/retired-pages.mjs <the files to upload> <the site's address>
import fs from 'node:fs';
import path from 'node:path';
import { pageFile, sitemapAddresses } from './static-files.mjs';

const [folder, site] = process.argv.slice(2);
if (!folder || !site) throw new Error('retired-pages.mjs <folder> <site>');

const answer = await fetch(new URL('/sitemap.xml', site), { signal: AbortSignal.timeout(30_000) });
// A site from before the static pages has no sitemap: the app answers for it, or nothing does
if (!answer.ok && answer.status !== 404) throw new Error(`${answer.url}: ${answer.status}`);
const addresses = answer.ok ? sitemapAddresses(await answer.text()) : null;

const retired = (addresses ?? []).filter(
  address => !fs.existsSync(path.join(folder, pageFile(address)))
);
for (const address of retired) {
  const file = path.join(folder, pageFile(address));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  console.log(`retired: ${address}`);
}
console.log(
  addresses
    ? `${site}: ${addresses.length} pages, ${retired.length} of them retired`
    : `${site} has no sitemap yet`
);
