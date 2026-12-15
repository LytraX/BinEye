// The documentation's BitsMixer examples on the real engine (docs/en/architecture/DOCS.md, "Checks"): opens
// every op's page, presses *Open in BitsMixer* on each example and compares what the document's
// nodes give with the op's examples.json. Run it by hand, with the dev server up, when the drawing,
// the document it makes, an example or an op it uses changes.
//
// Usage: node scripts/docs/check-examples.mjs [--only bits/xor,encode/json] [--port N]
//   [--chrome path] [--url http://localhost:5173] [--headless]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { connectPage, DEFAULT_URL, openBrowser, parseOptions, ROOT, sleep } from '../e2e/cdp.mjs';

const options = parseOptions(process.argv.slice(2), {
  only: '',
  port: '',
  chrome: undefined,
  url: DEFAULT_URL,
  headless: Boolean,
});
const only = options.only && options.only.split(',');

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { pages } = await loadSite();
/** Every example of an op shown: its page, its place in it and its steps */
const examples = pages.flatMap(({ address, body }) =>
  body
    .filter(
      block =>
        block.kind === 'component' &&
        block.name === 'Example' &&
        block.data.drawing.tool === 'bitsmixer'
    )
    .map(({ data: { open } }, at) => {
      const [folder, id] = open.split('#');
      const file = join(ROOT, 'src-shared/ops', folder, 'examples.json');
      const { examples: all } = JSON.parse(readFileSync(file, 'utf8'));
      return { address, at, folder, open, steps: all.find(example => example.id === id).steps };
    })
    .filter(({ folder }) => !only || only.includes(folder))
);

/** In the page: opens the example, waits for the engine and reads what each step asks for */
async function run(address, open, steps) {
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const until = async (what, find) => {
    for (let i = 0; i < 400; i++) {
      const found = find();
      if (found) return found;
      await wait(50);
    }
    throw new Error(`no ${what}`);
  };
  history.pushState(null, '', address);
  dispatchEvent(new PopStateEvent('popstate'));
  const figure = await until('example', () =>
    document.querySelector(`[data-doc-example="${open}"]`)
  );
  const before = window.__bitsmixer?.useDocStore.getState().docId;
  figure.querySelector('figcaption button').click();
  const monitor = () =>
    [...document.querySelectorAll('[data-node-canvas-node]')].some(n => n.getClientRects().length);
  const { runtime, useEngineStore, useSheetStore } = await until('sheet', () => {
    const handle = window.__bitsmixer;
    const ready = location.pathname === '/tools/bitsmixer' && monitor() && handle;
    return ready && (!before || handle.useDocStore.getState().docId !== before) && handle;
  });
  // The sheet is the example's own once it has all its nodes
  await until('nodes', () =>
    steps.every(step => useSheetStore.getState().nodes.some(node => node.id === step.request.node))
  );
  const client = await runtime.engineClient();
  const values = [];
  for (const { request, expect } of steps) {
    const { node } = request;
    const op = useSheetStore.getState().nodes.find(n => n.id === node).op;
    const port = request.port ?? window.__outputs[op];
    if (expect.outcome === 'error') {
      const error = await until('error', () => {
        const { status, results } = useEngineStore.getState();
        return status[node]?.error ?? results[node]?.error;
      });
      values.push(error.key);
      continue;
    }
    let read;
    // The first one is asked before the engine has the graph
    for (let i = 0; !read; i++) {
      read = await client.request(node, port, 0, 1 << 20, {}).result.catch(async error => {
        if (i === 100 || !String(error).includes('graphUnknownNode')) throw error;
        await wait(50);
      });
    }
    const { bytes, size } = read;
    values.push(
      [...new Uint8Array(bytes.slice(0, size))].map(b => b.toString(16).padStart(2, '0')).join('')
    );
  }
  return values;
}

const wanted = ({ expect }) => {
  if (expect.outcome === 'error') return expect.error;
  if ('hex' in expect.out) return expect.out.hex;
  return Buffer.from(expect.out.text).toString('hex');
};

const { loadOps } = await import('../bitsmixer/lib/ops.mjs');
const outputs = Object.fromEntries(loadOps().map(({ spec }) => [spec.id, spec.outputs[0].id]));

const browser = await openBrowser(options);
const page = await connectPage(browser.target);
let wrong = 0;
try {
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: 1600,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // The handle of the checks (e2e-handle.ts) in a built app too
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('bineye.e2e', '1'); } catch {}
      window.__outputs = ${JSON.stringify(outputs)};`,
  });
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: `${options.url}/help/en/` });
  for (let i = 0; i < 100; i++) {
    if (await page.evaluate(`!!document.querySelector('[data-docs-kind]')`).catch(() => false))
      break;
    await sleep(200);
  }
  for (const { address, open, steps } of examples) {
    const got = await page
      .evaluate(
        `(${run})(${JSON.stringify(address)}, ${JSON.stringify(open)}, ${JSON.stringify(steps)})`
      )
      .catch(error => [String(error.message)]);
    const right = steps.every((step, i) => got[i] === wanted(step));
    if (!right) wrong++;
    console.log(`${right ? 'ok   ' : 'WRONG'} ${open}`);
    if (!right) console.log(`      expected ${steps.map(wanted)}\n      got      ${got}`);
  }
} finally {
  page.close();
  await browser.close();
}
console.log(
  wrong ? `${wrong} of ${examples.length} wrong` : `${examples.length} examples: all right`
);
process.exitCode = wrong ? 1 : 0;
