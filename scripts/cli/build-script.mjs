// The command-line program's script (src-shared/typescript/headless/main.ts) as one file, for
// src-cli/CMakeLists.txt to embed.
//
// Usage: node scripts/cli/build-script.mjs --out <file.js> [--meta <file.json>] [--no-minify]

import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { opsModuleSource } from '../bitsmixer/vite-plugin-bitsmixer.mjs';
import { REPO } from '../bitsmixer/lib/ops.mjs';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({
  options: {
    out: { type: 'string' },
    meta: { type: 'string' },
    'no-minify': { type: 'boolean' },
  },
});
if (!options.out) throw new Error('--out <file.js> is needed');

const OPS_ID = 'virtual:bitsmixer-ops';

const { metafile } = await build({
  absWorkingDir: REPO,
  entryPoints: ['src-shared/typescript/headless/main.ts'],
  outfile: path.resolve(options.out),
  bundle: true,
  format: 'iife',
  // The program calls bineyeCli.run()
  globalName: 'bineyeCli',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  // Node's condition would bring modules of its own
  conditions: ['browser', 'import', 'default'],
  target: 'es2023',
  minify: !options['no-minify'],
  tsconfig: 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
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
          contents: opsModuleSource(),
          loader: 'js',
        }));
      },
    },
  ],
});
if (options.meta) fs.writeFileSync(options.meta, JSON.stringify(metafile));
