#!/usr/bin/env node
// The web server's part of the documentation (docs/en/architecture/DOCS.md, "The static pages"),
// made from a finished build of the web app and kept apart from it: the desktop app embeds that
// build, and these files are only for a web server.
//
//   node scripts/docs/static-pages.mjs [--app dist] [--out dist-pages]
//
//   <out>/site/help-pages/…   each page's HTML: the app's index.html with the page's text in it
//   <out>/site/assets/…       the styles all of them share
//   <out>/site/sitemap.xml, robots.txt
//   <out>/reference.json      each reference page as plain text, for a command line to carry
//
// It fails when a page comes out without its text or its title, or when one of the site has none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { REPO } from '../bitsmixer/lib/ops.mjs';
import { pageFile } from './static-files.mjs';

const { startLoaderHtml } = await importRepo('src-shared/typescript/ui/start-loader-html.ts');
const { STATIC_PAGE_ATTRIBUTE } = await importRepo('src-shared/typescript/docs/static-page.ts');
const { renderText } = await importRepo('src-shared/typescript/docs/text.ts');
const { missingWords } = await importRepo('scripts/docs/static-page-check.ts');
const { loadSite } = await importRepo('scripts/docs/site.ts');

const STATIC = path.join(REPO, 'src-app/features/docs/static');
const VIEW = 'features/docs/index.ts';

const { values } = parseArgs({
  options: { app: { type: 'string' }, out: { type: 'string' } },
});
const app = path.resolve(values.app ?? path.join(REPO, 'dist'));
const out = path.resolve(values.out ?? path.join(REPO, 'dist-pages'));

const escape = text => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** `html` with the one place of `from` replaced; the app's page changed if there isn't one */
function replaceOnce(html, from, to) {
  const parts = html.split(from);
  if (parts.length !== 2) throw new Error(`index.html has ${parts.length - 1} of ${from}`);
  return parts.join(to);
}

/**
 * What the app's modules look at as they load, with no reader known: no system, no host, nothing
 * kept. The notices' library (goober) writes its styles into an element it finds here
 */
function noReader() {
  const nothingKept = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const globals = {
    window: {
      _goober: { parentNode: {}, firstChild: { data: '' } },
      addEventListener: () => {},
    },
    navigator: { userAgent: '', platform: '' },
    localStorage: nothingKept,
    sessionStorage: nothingKept,
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

/** The module that draws a page, built for Node with the app's own configuration */
async function drawingModule(dir) {
  await build({
    root: path.join(REPO, 'src-app'),
    configFile: path.join(REPO, 'vite.config.ts'),
    // The pages name the app's files from the site's root
    base: '/',
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: path.join(STATIC, 'static-pages.tsx'),
      outDir: dir,
      emptyOutDir: true,
      copyPublicDir: false,
      manifest: false,
      rollupOptions: { output: { entryFileNames: 'static-pages.mjs' } },
    },
  });
  noReader();
  return import(pathToFileURL(path.join(dir, 'static-pages.mjs')).href);
}

/** The script inside each page, in one piece */
async function settleScript() {
  const [{ output }] = await build({
    root: REPO,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    plugins: [tsconfigPaths({ root: REPO })],
    build: {
      write: false,
      lib: { entry: path.join(STATIC, 'settle.ts'), formats: ['iife'], name: 'bineyeSettle' },
    },
  });
  const { code } = output.find(item => item.type === 'chunk');
  if (/<\/script/i.test(code)) throw new Error('the pages’ script would end its element');
  return code.trim();
}

/** The style sheets the view needs besides the app's own, and the scripts it starts with */
function viewFiles(manifest) {
  const styles = new Set();
  const scripts = new Set();
  const add = key => {
    const item = manifest[key];
    if (!item) throw new Error(`the build's manifest has no ${key}`);
    if (item.isEntry || scripts.has(item.file)) return;
    scripts.add(item.file);
    for (const file of item.css ?? []) styles.add(file);
    for (const each of item.imports ?? []) add(each);
  };
  add(VIEW);
  return { styles: [...styles], scripts: [...scripts] };
}

/** Without the app nothing answers a press, and what it would unfold shows */
const WITHOUT_SCRIPT = [
  '[role=search],button[inert]:not(:has(img)){display:none!important}',
  'li[hidden]{display:list-item}',
  'pre>[data-rest]{display:inline}',
  // A value's node has the height of its first lines: the rest scrolls in it
  'pre:has(>[data-rest]){max-height:168px;overflow:auto!important}',
].join('');

function pageHtml(template, { address, head, html, ownSystem }, { links, script }) {
  const { title, description, canonical } = head;
  let page = template.before;
  page = replaceOnce(page, template.title, `<title>${escape(title)}</title>`);
  page = replaceOnce(
    page,
    template.description,
    `<meta name="description" content="${escape(description)}" />`
  );
  page = replaceOnce(
    page,
    '</head>',
    `${links}<link rel="canonical" href="${escape(canonical)}">` +
      `<noscript><style>${WITHOUT_SCRIPT}</style></noscript></head>`
  );
  const own = ownSystem
    ? `window.bineyeOwnSystem=${JSON.stringify(ownSystem).replace(/</g, '\\u003c')};`
    : '';
  return (
    `${page}<div id="root" ${STATIC_PAGE_ATTRIBUTE}="${address}">${html}</div>` +
    `<script>${own}${script}</script>${template.after}`
  );
}

/** The app's page in parts: before its element and after it, and what each page has its own of */
function readTemplate() {
  const html = readApp('index.html');
  const root = `<div id="root">${startLoaderHtml()}</div>`;
  const parts = html.split(root);
  if (parts.length !== 2) throw new Error('index.html has no element with the start’s loader');
  const one = pattern => {
    const found = html.match(pattern);
    if (!found) throw new Error(`index.html has no ${pattern}`);
    return found[0];
  };
  const before = replaceOnce(
    parts[0],
    '<html lang="en">',
    // The theme's colours are by this name, which the app sets itself when it runs
    '<html lang="en" data-joy-color-scheme="dark">'
  );
  return {
    before,
    after: parts[1],
    title: one(/<title>[^<]*<\/title>/),
    description: one(/<meta name="description"[^>]*>/),
  };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const hashed = (name, text, extension) =>
  `assets/${name}-${createHash('sha256').update(text).digest('base64url').slice(0, 8)}.${extension}`;

const readApp = file => fs.readFileSync(path.join(app, file), 'utf8');

/** The app's font, the part of it for Latin letters */
function textFont() {
  const found = fs
    .readdirSync(path.join(app, 'assets'))
    .filter(name => /^inter-latin-400-normal-.*\.woff2$/.test(name));
  if (found.length !== 1) throw new Error(`the build has ${found.length} files of the text's font`);
  return `assets/${found[0]}`;
}

const entryStyle = manifest => manifest['index.html'].css[0];

async function main() {
  const { pages: all } = await loadSite();
  const manifest = JSON.parse(readApp('.vite/manifest.json'));
  const template = readTemplate();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bineye-static-pages-'));
  const drawn = new Map();
  const problems = [];
  const site = path.join(out, 'site');
  try {
    const { addresses, drawStaticPage } = await drawingModule(temp);
    for (const address of addresses) drawn.set(address, await drawStaticPage(address));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  // The theme's rules first, as the app puts them
  const styles = new Set([...drawn.values()].flatMap(page => page.styles));
  const css = [...styles].sort((a, b) => isGlobal(b) - isGlobal(a)).join('\n');
  const { styles: viewStyles, scripts } = viewFiles(manifest);
  const shared = hashed('help-pages', css, 'css');
  const links = [
    // The text's font comes with the styles, not after them: it would move the text it arrives to
    `<link rel="preload" as="font" type="font/woff2" crossorigin href="./${textFont()}">`,
    ...[...viewStyles, shared].map(file => `<link rel="stylesheet" crossorigin href="./${file}">`),
    ...scripts.map(file => `<link rel="modulepreload" crossorigin href="./${file}">`),
  ].join('');
  const script = await settleScript();

  fs.rmSync(out, { recursive: true, force: true });
  write(path.join(site, shared), css);
  const rules = [...viewStyles.map(readApp), readApp(entryStyle(manifest)), css].join('\n');
  let bytes = 0;
  for (const [address, page] of drawn) {
    const html = pageHtml(template, { address, ...page }, { links, script });
    write(path.join(site, pageFile(address)), html);
    bytes += Buffer.byteLength(html);
    for (const [, name] of html.matchAll(/(?:src|href)="(?:\.\/|\/)(assets\/[^"]+)"/g)) {
      if (!fs.existsSync(path.join(app, name)) && !fs.existsSync(path.join(site, name)))
        problems.push(`${address}: there is no ${name}`);
    }
  }

  // Node's build and the browser's name a style by the same rule; a name without one isn't drawn
  const classes = new Set(
    [...drawn.values()].flatMap(({ html }) =>
      [...html.matchAll(/ class="([^"]+)"/g)].flatMap(([, names]) => names.split(' '))
    )
  );
  for (const name of classes)
    if (/^(_|css-)/.test(name) && !rules.includes(`.${name}`))
      problems.push(`the style ${name} isn't in the app's files`);

  for (const page of all) {
    const of = drawn.get(page.address);
    if (!of) {
      problems.push(`${page.address}: it has no static page`);
      continue;
    }
    if (!of.head.title.includes(page.title) && page.kind !== 'home')
      problems.push(`${page.address}: its title is "${of.head.title}"`);
    const missing = missingWords(of.html, page);
    if (missing.length)
      problems.push(`${page.address}: its static page lacks ${missing.slice(0, 5).join(' · ')}`);
  }
  if (!all.length) problems.push('the site has no pages');

  const urls = [...drawn.values()].map(
    ({ head }) => `  <url><loc>${escape(head.canonical)}</loc></url>`
  );
  write(
    path.join(site, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      `${urls.join('\n')}\n</urlset>\n`
  );
  const origin = new URL([...drawn.values()][0].head.canonical).origin;
  write(
    path.join(site, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`
  );

  const reference = all
    .filter(page => page.address.includes('/reference/'))
    .map(page => ({
      address: page.address,
      title: page.title,
      ...(page.search.id ? { id: page.search.id } : {}),
      names: page.search.aliases,
      text: renderText(page),
    }));
  write(path.join(out, 'reference.json'), JSON.stringify(reference));

  for (const problem of problems) console.log(problem);
  console.log(
    problems.length
      ? `static pages: ${problems.length} problem(s)`
      : `static pages: ok (${drawn.size} pages, ${(bytes / 2 ** 20).toFixed(1)} MiB; ` +
          `${reference.length} reference pages as text)`
  );
  process.exitCode = problems.length ? 1 : 0;
}

const isGlobal = style => Number(!/^\.css-/.test(style));

await main();
