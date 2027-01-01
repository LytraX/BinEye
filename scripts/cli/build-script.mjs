// The script bineye-cli and the app's server for agents run (src-shared/typescript/headless/main.ts)
// as one file, for src-shared/cpp/headless/CMakeLists.txt to embed.
//
// Usage: node scripts/cli/build-script.mjs --out <file.js> [--reference <file.json>]
//          [--guides <file.json>] [--documents <file.json>] [--depfile <file.d>]
//          [--meta <file.json>] [--no-minify]
// --reference writes the reference pages as text and data (scripts/docs/reference.ts), for `ops --id`
// and the MCP server's describe_op; --guides the documentation's guides, for its read_guide;
// --documents its examples, for the checks beside this file (documents.mjs).
// The depfile lists what the bundle is made from, for the build system: the script's modules, and
// those of this file. The ops' JSON isn't in it: their folders are listed, so a new one counts too.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { opsModuleSource } from '../bitsmixer/vite-plugin-bitsmixer.mjs';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { readPackage, REPO } from '../utils/repo.mjs';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
  options: {
    out: { type: 'string' },
    reference: { type: 'string' },
    guides: { type: 'string' },
    documents: { type: 'string' },
    depfile: { type: 'string' },
    meta: { type: 'string' },
    'no-minify': { type: 'boolean' },
  },
});
if (!options.out) throw new Error('--out <file.js> is needed');

const OPS_ID = 'virtual:bitsmixer-ops';
const { version } = readPackage();

/** A path as a depfile has it */
const depPath = file => file.replaceAll('\\', '/').replaceAll('$', '$$$$').replace(/[ #]/g, '\\$&');

/**
 * A module of constants, each written as JSON, with the JSON in strings: the program's engine reads
 * those far faster than it compiles the same values as code
 */
function jsonSource(source) {
  return source.replace(
    /^export const (\w+) = (.*);$/gm,
    (_, name, json) => `export const ${name} = JSON.parse(${JSON.stringify(json)});`
  );
}

/** A bundle that breaks a rule is no bundle: the next build makes it again */
function fail(why) {
  fs.rmSync(options.out);
  throw new Error(`${options.out}: ${why}`);
}

const { metafile } = await build({
  absWorkingDir: REPO,
  entryPoints: ['src-shared/typescript/headless/main.ts'],
  outfile: path.resolve(options.out),
  bundle: true,
  format: 'iife',
  // The program calls bineyeCli.main()
  globalName: 'bineyeCli',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  // Node's condition would bring modules of its own
  conditions: ['browser', 'import', 'default'],
  target: 'es2023',
  minify: !options['no-minify'],
  tsconfig: 'tsconfig.json',
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env.DEV': 'false',
    BINEYE_VERSION: JSON.stringify(version),
  },
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  plugins: [
    {
      name: 'bitsmixer-ops',
      setup(b) {
        b.onResolve({ filter: /^virtual:bitsmixer-ops$/ }, () => ({
          path: OPS_ID,
          namespace: OPS_ID,
        }));
        b.onLoad({ filter: /.*/, namespace: OPS_ID }, () => ({
          contents: jsonSource(opsModuleSource()),
          loader: 'js',
        }));
      },
    },
  ],
});

// The program's engine compares by character codes there, without a word, where a browser sorts by
// its language
if (fs.readFileSync(options.out, 'utf8').includes('localeCompare')) {
  fail('localeCompare sorts differently here: compare with < and >');
}
// The program has no page, and the app's code expects one: only its texts are shared with it
const pageCode = Object.keys(metafile.inputs).filter(file =>
  /(^|\/)node_modules\/(react|react-[^/]+|zustand)\/|^src-app\//.test(file)
);
if (pageCode.length) fail(`the page's code is in it: ${pageCode.join(', ')}`);
const docsTexts = Object.keys(metafile.inputs).filter(file => /\/i18n\/.*\/docs[^/]*$/.test(file));
if (docsTexts.length) fail(`the documentation's texts are in it: ${docsTexts.join(', ')}`);

/** The files under a folder of the repository, for the depfile */
const filesUnder = folder =>
  fs
    .readdirSync(path.join(REPO, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(REPO, path.join(entry.parentPath, entry.name)));

/** What the documentation is made of: its pages, the ops' folders, the texts */
const REFERENCE_SOURCES = [
  'docs/en',
  'src-shared/ops',
  'src-app/i18n/languages/en',
  'src-shared/typescript/i18n/languages/en',
  'scripts/docs',
  'src-shared/typescript/docs',
];

if (options.reference || options.guides || options.documents) {
  const { loadSite } = await importRepo('scripts/docs/site.ts');
  const { guideTexts, referenceData } = await importRepo('scripts/docs/reference.ts');
  const { pages, documents } = await loadSite();
  // The ops' pages, which `ops --id` finds by their ids, the other nodes' pages, and those of the
  // calculator's groups, whose lines find their nodes
  const reference = referenceData(pages).filter(
    page => page.id || page.kind === 'node' || page.address.includes('/reference/words/calculator/')
  );
  if (options.reference) fs.writeFileSync(options.reference, JSON.stringify(reference));
  if (options.guides) fs.writeFileSync(options.guides, JSON.stringify(guideTexts(pages)));
  if (options.documents) fs.writeFileSync(options.documents, JSON.stringify(documents));
}

if (options.depfile) {
  const { metafile: own } = await build({
    absWorkingDir: REPO,
    entryPoints: [fileURLToPath(import.meta.url)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    write: false,
    metafile: true,
    logLevel: 'error',
  });
  // The version comes from package.json
  const files = [
    'package.json',
    ...Object.keys(metafile.inputs),
    ...Object.keys(own.inputs),
    ...(options.reference ? REFERENCE_SOURCES.flatMap(filesUnder) : []),
  ]
    .filter(file => !file.startsWith(`${OPS_ID}:`))
    .map(file => path.join(REPO, file));
  fs.writeFileSync(
    options.depfile,
    `${depPath(path.resolve(options.out))}: ${[...new Set(files)].map(depPath).join(' \\\n  ')}\n`
  );
}
if (options.meta) fs.writeFileSync(options.meta, JSON.stringify(metafile));
