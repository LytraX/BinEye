#!/usr/bin/env node
// Builds BitsMixer's self-test page (BinEye --bm-selftest) into a folder the desktop build embeds:
//
//   node scripts/bitsmixer/build-selftest-page.mjs --out <dir>
//
// The page is the client (src-shared/typescript/tools/bitsmixer/client/) and the script
// (src-shared/typescript/tools/bitsmixer/selftest/), as ES modules. No bundler: Node's own type
// stripping (module.stripTypeScriptTypes, Node 22.13+) turns each .ts into .js, and relative
// imports get their .js. So the desktop build needs Node only, as the op table's generator does,
// and the page stays out of the web app's dist/. Non-erasable TypeScript (enums, namespaces,
// parameter properties) fails the build, as it should.
import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.join(REPO, 'src-shared/typescript/tools/bitsmixer');
const DIRS = ['client', 'selftest'];

const args = process.argv.slice(2);
const outArg = args[args.indexOf('--out') + 1];
if (!args.includes('--out') || !outArg) {
  console.error('usage: build-selftest-page.mjs --out <dir>');
  process.exit(2);
}
const out = path.resolve(outArg);
if (typeof module.stripTypeScriptTypes !== 'function') {
  console.error(
    `build-selftest-page: Node ${process.version} has no module.stripTypeScriptTypes (22.13+)`
  );
  process.exit(1);
}

// Relative specifiers without an extension get .js: './client' -> './client.js'
function rewriteImports(js) {
  return js.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+?)\2/g,
    (all, head, q, spec) => (/\.[a-z]+$/i.test(spec) ? all : `${head}${q}${spec}.js${q}`)
  );
}

function writeIfChanged(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

// The warning Node prints for the experimental API isn't news here
process.removeAllListeners('warning');
let count = 0;
let changed = 0;
for (const dir of DIRS) {
  for (const name of fs.readdirSync(path.join(ROOT, dir)).sort()) {
    const src = path.join(ROOT, dir, name);
    if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) {
      const ts = fs.readFileSync(src, 'utf8');
      let js;
      try {
        js = module.stripTypeScriptTypes(ts, { mode: 'strip', sourceUrl: `${dir}/${name}` });
      } catch (error) {
        console.error(`build-selftest-page: ${dir}/${name}: ${error.message}`);
        process.exit(1);
      }
      changed += writeIfChanged(
        path.join(out, dir, name.replace(/\.ts$/, '.js')),
        rewriteImports(js)
      );
      count++;
    } else if (name.endsWith('.html')) {
      changed += writeIfChanged(path.join(out, dir, name), fs.readFileSync(src, 'utf8'));
      count++;
    }
  }
}
console.log(
  `build-selftest-page: ${count} files${changed ? `, ${changed} written` : ' (unchanged)'}`
);
