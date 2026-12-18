/**
 * Measures each kind of BitsMixer node as the canvas draws it new, at zoom 100 %: its size and
 * the height of each port. Writes them to `edit/measured-node-sizes.json`, which
 * `measured-node-sizes.test.ts` compares with the sizes the edits give a node before it is
 * measured (`estimatedSize`, `nodeSize`). Run it again after a change to how a node is drawn:
 *
 *   BINEYE_DEV_PORT=5610 node scripts/e2e/measure-node-sizes.mjs [--port N] [--headless]
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_URL,
  ROOT,
  VIEWPORT,
  connectPage,
  openBrowser,
  parseOptions,
  sleep,
} from './cdp.mjs';

const OUT = join(ROOT, 'src-shared/typescript/tools/bitsmixer/edit/measured-node-sizes.json');

/**
 * The kinds measured: an op of one input, one of two, the Template, and every other kind a sheet
 * shows (a chain's own Input and Output show only on the chain's sheet)
 */
const KINDS = [
  ['op', { kind: 'op', op: 'encode.hex.encode' }],
  ['op, two inputs', { kind: 'op', op: 'bits.logic.xor' }],
  ['template', { kind: 'op', op: 'text.template.fill' }],
  ['file', { kind: 'file' }],
  ['input', { kind: 'input' }],
  ['input.number', { kind: 'input.number' }],
  ['input.list', { kind: 'input.list' }],
  ['reroute', { kind: 'reroute' }],
  ['monitor.hex', { kind: 'monitor.hex' }],
  ['monitor.text', { kind: 'monitor.text' }],
  ['monitor.tree', { kind: 'monitor.tree' }],
  ['monitor.check', { kind: 'monitor.check' }],
  ['tree', { kind: 'tree' }],
  ['monitor.entropy', { kind: 'monitor.entropy' }],
  ['monitor.diff', { kind: 'monitor.diff' }],
  ['monitor.report', { kind: 'monitor.report' }],
  ['monitor.image', { kind: 'monitor.image' }],
  ['monitor.save', { kind: 'monitor.save' }],
];

/** Evaluated in the page: adds each node alone, measures it once drawn, and takes it away */
async function measureIn(kinds) {
  const path = '/features/tools/bitsmixer/stores/sheet-store.ts';
  const entry = performance
    .getEntriesByType('resource')
    .map(e => e.name)
    .filter(n => new URL(n).pathname === path)
    .pop();
  const { useSheetStore } = await import(entry ?? path);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = {};
  for (const [name, node] of kinds) {
    const store = useSheetStore.getState();
    const id = store.addNode(node, { x: 40, y: 40 });
    let el = null;
    for (let i = 0; i < 50 && !el; i++) {
      await sleep(100);
      el = document.querySelector(`[data-node-canvas-node="${id}"]`);
    }
    if (!el) {
      out[name] = { error: 'not drawn' };
      continue;
    }
    // Long enough for the node's own measuring (fonts, a field's rows) to settle
    await sleep(800);
    const zoom = el.getBoundingClientRect().width / el.offsetWidth;
    const top = el.getBoundingClientRect().top;
    const dots = [...document.querySelectorAll(`[data-node-id="${id}"]:not([data-socket])`)];
    const ports = {};
    for (const dot of dots) {
      const r = dot.getBoundingClientRect();
      ports[dot.dataset.pointId] = Math.round((r.top + r.height / 2 - top) / zoom);
    }
    out[name] = { node, width: el.offsetWidth, height: el.offsetHeight, ports };
    useSheetStore.getState().removeNode(id);
    await sleep(100);
  }
  return out;
}

const options = parseOptions(process.argv.slice(2), {
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
});
const browser = await openBrowser(options);
const page = await connectPage(browser.target);
try {
  await page.send('Emulation.setDeviceMetricsOverride', {
    ...VIEWPORT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.send('Page.navigate', { url: `${options.url ?? DEFAULT_URL}/tools/bitsmixer` });
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    await sleep(200);
    ready = await page
      .evaluate(`document.querySelector('[data-node-canvas-container]') !== null`)
      .catch(() => false);
  }
  if (!ready) throw new Error('The BitsMixer sheet did not show');
  await sleep(1000);
  const sizes = await page.evaluate(`(${measureIn.toString()})(${JSON.stringify(KINDS)})`);
  writeFileSync(OUT, `${JSON.stringify(sizes, null, 2)}\n`);
  for (const [name, size] of Object.entries(sizes)) console.log(name, JSON.stringify(size));
} finally {
  page.close();
  await browser.close();
}
