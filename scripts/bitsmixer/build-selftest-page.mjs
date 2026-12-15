#!/usr/bin/env node
// Builds BitsMixer's self-test page (BinEye --bm-selftest) into a folder the desktop build embeds:
//
//   node scripts/bitsmixer/build-selftest-page.mjs --out <dir>
//   node scripts/bitsmixer/build-selftest-page.mjs --list    the sources, one per line, from ROOT
//
// The page is the client (src-shared/typescript/tools/bitsmixer/client/), the script
// (src-shared/typescript/tools/bitsmixer/selftest/) and every module they import, as ES modules in
// the folders they have under src-shared/typescript, so a relative import finds its file. No
// bundler: Node's own type stripping (module.stripTypeScriptTypes, Node 22.13+) turns each .ts into
// .js, and relative imports get their .js. So the desktop build needs Node only, as the op table's
// generator does, and the page stays out of the web app's dist/. Non-erasable TypeScript (enums,
// namespaces, parameter properties) fails the build, as it should, and so does an import the page
// can't have: a package, an alias, a file that isn't there.
import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.join(REPO, 'src-shared/typescript');
const DIRS = ['tools/bitsmixer/client', 'tools/bitsmixer/selftest'];

const args = process.argv.slice(2);
const list = args.includes('--list');
const outArg = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
if (!list && !outArg) {
  console.error('usage: build-selftest-page.mjs --out <dir> | --list');
  process.exit(2);
}

function fail(message) {
  console.error(`build-selftest-page: ${message}`);
  process.exit(1);
}

if (typeof module.stripTypeScriptTypes !== 'function') {
  fail(`Node ${process.version} has no module.stripTypeScriptTypes (22.13+)`);
}

// A statement's specifier: at a line's start (an import, an export ... from, or the last line of one
// that takes several), or import('...')
const SPECIFIER =
  /(^(?:import|export)\b[^'";]*?\bfrom\s*|^import\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/gm;

/** The page's files, from ROOT: each one's text, as the page has it */
function pageFiles() {
  const files = new Map();
  const queue = DIRS.flatMap(dir =>
    fs
      .readdirSync(path.join(ROOT, dir))
      .filter(name => /\.(ts|html)$/.test(name) && !/\.(test|d)\.ts$/.test(name))
      .map(name => `${dir}/${name}`)
  );
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (files.has(file)) continue;
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (file.endsWith('.html')) {
      files.set(file, text);
      continue;
    }
    let js;
    try {
      js = module.stripTypeScriptTypes(text, { mode: 'strip', sourceUrl: file });
    } catch (error) {
      fail(`${file}: ${error.message}`);
    }
    js = js.replace(SPECIFIER, (_all, head, quote, spec) => {
      const source = `${path.posix.join(path.posix.dirname(file), spec)}.ts`;
      if (!spec.startsWith('.') || !fs.existsSync(path.join(ROOT, source))) {
        fail(`${file} imports '${spec}', which the page can't have`);
      }
      queue.push(source);
      return `${head}${quote}${spec}.js${quote}`;
    });
    files.set(file, js);
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}

function writeIfChanged(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

// The warning Node prints for the experimental API isn't news here
process.removeAllListeners('warning');
const files = pageFiles();
if (list) {
  console.log([...files.keys()].join('\n'));
} else {
  const out = path.resolve(outArg);
  let changed = 0;
  for (const [file, text] of files) {
    changed += writeIfChanged(path.join(out, file.replace(/\.ts$/, '.js')), text);
  }
  console.log(
    `build-selftest-page: ${files.size} files${changed ? `, ${changed} written` : ' (unchanged)'}`
  );
}
