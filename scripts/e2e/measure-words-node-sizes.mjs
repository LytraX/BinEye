/**
 * Measures the nodes of Words' calculator as the canvas draws them, at zoom 100 %: the size and the
 * height of each port, of every type with values of several widths and with the settings that
 * change its rows (mcp/test-nodes.ts). Writes them to `node-types/measured-node-sizes.json`, which
 * `words-layout.test.ts` holds the estimates to. Run it again after a change to how a node is drawn:
 *
 *   BINEYE_DEV_PORT=5610 node scripts/e2e/measure-words-node-sizes.mjs [--port N] [--headless]
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { opsModuleSource } from '../bitsmixer/vite-plugin-bitsmixer.mjs';
import { ROOT, openApp, parseOptions, sleep } from './cdp.mjs';

const OUT = join(
  ROOT,
  'src-app/features/tools/words/features/calculator/node-types/measured-node-sizes.json'
);
/** Nodes in one document: more make the page slow to draw */
const AT_ONCE = 60;

/** The edits that make the nodes are TypeScript with the app's paths: bundled, as the command line is */
async function importCases() {
  const OPS = 'virtual:bitsmixer-ops';
  const folder = mkdtempSync(join(tmpdir(), 'bineye-nodes-'));
  const outfile = join(folder, 'cases.mjs');
  await build({
    absWorkingDir: ROOT,
    entryPoints: ['src-shared/typescript/mcp/test-nodes.ts'],
    bundle: true,
    outfile,
    format: 'esm',
    platform: 'node',
    tsconfig: 'tsconfig.json',
    logLevel: 'error',
    plugins: [
      {
        name: 'bitsmixer-ops',
        setup(b) {
          b.onResolve({ filter: /^virtual:bitsmixer-ops$/ }, () => ({ path: OPS, namespace: OPS }));
          b.onLoad({ filter: /.*/, namespace: OPS }, () => ({
            contents: opsModuleSource(),
            loader: 'js',
          }));
        },
      },
    ],
  });
  try {
    return await import(pathToFileURL(outfile));
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/** Evaluated in the page: each node's size and its ports' heights, once they stay the same */
async function measureIn(ids) {
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const read = () =>
    ids.map(id => {
      const el = document.querySelector(`[data-node-canvas-node="${id}"]`);
      if (!el) return null;
      const { top, width } = el.getBoundingClientRect();
      const zoom = width / el.offsetWidth;
      const ports = {};
      for (const dot of document.querySelectorAll(`[data-node-id="${id}"]:not([data-socket])`)) {
        const r = dot.getBoundingClientRect();
        ports[dot.dataset.pointId] = Math.round((r.top + r.height / 2 - top) / zoom);
      }
      return { width: el.offsetWidth, height: el.offsetHeight, ports };
    });
  let last = '';
  for (let i = 0, same = 0; i < 600 && same < 20; i++) {
    await frame();
    const now = JSON.stringify(read());
    same = now === last && !now.includes('null') ? same + 1 : 0;
    last = now;
  }
  return JSON.parse(last);
}

const { NODE_CASES, caseName, textOfCases } = await importCases();
const options = parseOptions(process.argv.slice(2), {
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
});
const page = await openApp(options);
try {
  const lines = [];
  for (let at = 0; at < NODE_CASES.length; at += AT_ONCE) {
    const cases = NODE_CASES.slice(at, at + AT_ONCE);
    const { text, ids } = textOfCases(cases);
    if (!(await page.evaluate(`__e2e.loadDocument(${JSON.stringify(text)}, "c")`)))
      throw new Error('The calculator was not shown');
    await sleep(200);
    const sizes = await page.evaluate(`(${measureIn.toString()})(${JSON.stringify(ids)})`);
    sizes.forEach((size, i) => {
      if (!size) throw new Error(`${caseName(cases[i])}: not drawn`);
      lines.push(`  ${JSON.stringify(caseName(cases[i]))}: ${JSON.stringify(size)}`);
    });
  }
  // A line each, so that a change to one node's drawing is a line of the diff
  writeFileSync(OUT, `{\n${lines.join(',\n')}\n}\n`);
  console.log(`${lines.length} nodes measured`);
} finally {
  await page.close();
}
