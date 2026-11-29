// The extension's bundle as it ships (`npm run build:vscode`): no test hook in it. The chain
// library's test pause (library-host.ts, esbuild's BM_LIBRARY_TEST_HOOKS) leaves its environment
// variable's name in the extension's code, and the page's debug handle (probe-mode.ts) leaves
// `__bmLibrary` in the page's; a bundle with either is refused.
//
//   node scripts/check-vscode-bundle.mjs [<the extension's out folder> [<the page's dist folder>]]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(REPO, 'src-vscode', 'out'));
const dist = path.resolve(process.argv[3] ?? path.join(REPO, 'src-vscode', 'dist'));

const MARKS = [
  { dir: out, mark: 'BINEYE_BM_LIBRARY_WRITE_DELAY_MS', what: "the chain library's test pause" },
  { dir: dist, mark: '__bmLibrary', what: "the chain library's debug handle" },
];

let found = 0;
for (const { dir, mark, what } of MARKS) {
  if (!fs.existsSync(dir)) {
    console.error(`check-vscode-bundle: ${dir} isn't there (build it first)`);
    process.exit(1);
  }
  (function scan(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) scan(p);
      else if (/\.(c?js|m?js|html)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes(mark)) {
        console.error(`check-vscode-bundle: ${path.relative(REPO, p)} has ${what} (${mark})`);
        found++;
      }
    }
  })(dir);
}
if (found) process.exit(1);
console.log("check-vscode-bundle: no test hook in the extension's bundle");
