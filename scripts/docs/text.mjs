#!/usr/bin/env node
// Prints a page of the documentation as plain text.
//
//   node scripts/docs/text.mjs <page, op id or node>
//
// <page>: its address, or the end of it (install/windows, words/bits-sheet); an op by its id
// (encode.base64.encode), a node of Words' calculator by its key (operation.shift-left,
// selector.bit-range). Without one, the addresses of all pages. --json prints every page as the
// build makes it: docs-pages.test.tsx draws them.
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { renderText } = await importRepo('src-shared/typescript/docs/text.ts');

const [name] = process.argv.slice(2);
const { pages, contents, search, documents } = await loadSite();
if (name === '--json') {
  process.stdout.write(JSON.stringify({ pages, contents, search, documents }));
} else if (!name) {
  for (const page of pages) console.log(page.address);
} else {
  const wanted = name.replace(/\/+$/, '');
  const page =
    pages.find(p => p.search.id === name && (p.kind === 'op' || p.kind === 'node')) ??
    pages.find(p => p.address.replace(/\/$/, '') === wanted) ??
    pages.find(p => p.address.endsWith(`/${wanted.replace(/^\//, '')}`));
  if (page) process.stdout.write(renderText(page));
  else {
    console.error(`no page "${name}"`);
    process.exitCode = 1;
  }
}
