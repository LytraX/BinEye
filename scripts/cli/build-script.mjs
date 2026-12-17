// The command-line program's script (src-shared/typescript/headless/main.ts) as one file, for
// src-cli/CMakeLists.txt to embed.
//
// Usage: node scripts/cli/build-script.mjs --out <file.js> [--depfile <file.d>]
//          [--meta <file.json>] [--no-minify]
// The depfile lists what the bundle is made from, for the build system: the script's modules, and
// those of this file. The ops' JSON isn't in it: their folders are listed, so a new one counts too.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { opsModuleSource } from '../bitsmixer/vite-plugin-bitsmixer.mjs';
import { REPO } from '../bitsmixer/lib/ops.mjs';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
  options: {
    out: { type: 'string' },
    depfile: { type: 'string' },
    meta: { type: 'string' },
    'no-minify': { type: 'boolean' },
  },
});
if (!options.out) throw new Error('--out <file.js> is needed');

const OPS_ID = 'virtual:bitsmixer-ops';
const PACKAGE = 'package.json';
const { version } = JSON.parse(fs.readFileSync(path.join(REPO, PACKAGE), 'utf8'));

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
const docsTexts = Object.keys(metafile.inputs).filter(file => /\/i18n\/.*\/docs[^/]*$/.test(file));
if (docsTexts.length) fail(`the documentation's texts are in it: ${docsTexts.join(', ')}`);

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
  const files = [PACKAGE, ...Object.keys(metafile.inputs), ...Object.keys(own.inputs)]
    .filter(file => !file.startsWith(`${OPS_ID}:`))
    .map(file => path.join(REPO, file));
  fs.writeFileSync(
    options.depfile,
    `${depPath(path.resolve(options.out))}: ${[...new Set(files)].map(depPath).join(' \\\n  ')}\n`
  );
}
if (options.meta) fs.writeFileSync(options.meta, JSON.stringify(metafile));
