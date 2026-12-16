// The documentation's BitsMixer examples on the real engine (docs/en/architecture/DOCS.md,
// "Checks"): opens every page with one, presses *Open in BitsMixer* on each example and compares what
// the document's nodes give with the op's examples.json, and what the views of a node's example show
// with its drawing. No node of the opened sheet may stand on another.
// Run it by hand, with the dev server up, when the drawing,
// the document it makes, an example or an op it uses changes.
//
// Usage: node scripts/docs/check-examples.mjs [--only bits/xor,encode/json,monitor.check] [--port N]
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
const { entryOffset, itemRange, LIST_ENTRY, LIST_TRAILER, readListTrailer } = await importRepo(
  'src-shared/typescript/tools/bitsmixer/list-value.ts'
);
const { pages } = await loadSite();
/** What a node's example is called before its key: the tool's own, where an op's has its folder */
const NODES = 'bitsmixer/';
/** Every example shown: its page, its place in it, and an op's steps or a node's drawing */
const examples = pages.flatMap(({ address, body }) =>
  body
    .filter(
      block =>
        block.kind === 'component' &&
        block.name === 'Example' &&
        block.data.drawing.tool === 'bitsmixer'
    )
    .map(({ data: { open, drawing } }, at) => {
      const [folder, id] = open.split('#');
      if (folder.startsWith(NODES))
        return { address, at, folder: folder.slice(NODES.length), open, drawing };
      const file = join(ROOT, 'src-shared/ops', folder, 'examples.json');
      const { examples: all } = JSON.parse(readFileSync(file, 'utf8'));
      return { address, at, folder, open, steps: all.find(example => example.id === id).steps };
    })
    .filter(({ folder }) => !only || only.includes(folder))
);

/**
 * In the page: opens the example, waits for the engine and reads what each step asks for, or what
 * each of the `views` shows once it shows what's wanted (or never does)
 */
async function run(address, open, steps, views) {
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
    [...steps.map(step => step.request.node), ...views.map(view => view.id)].every(id =>
      useSheetStore.getState().nodes.some(node => node.id === id)
    )
  );
  // A view that draws its rows on a canvas keeps them beside it (`bmRows`)
  const shown = id => {
    const node = document.querySelector(`[data-node-canvas-node="${id}"]`);
    const rows = [...(node?.querySelectorAll('canvas') ?? [])].flatMap(
      canvas => canvas.bmRows ?? []
    );
    const ascii = hex =>
      hex.replace(/../g, byte => {
        const code = parseInt(byte, 16);
        return code >= 32 && code < 127 ? String.fromCharCode(code) : '.';
      });
    // As a person reads them: a hex row's offset, bytes and text, a difference's two line numbers and line
    const lines = rows.map(row =>
      row.hex !== undefined
        ? `${row.offset.toString(16).padStart(8, '0')} ${row.hex} ${ascii(row.hex)}`
        : row.kind !== undefined
          ? [row.a, row.b].map(at => (at === null ? '' : at + 1)).join('') + row.text
          : JSON.stringify(row)
    );
    return [node?.innerText, ...lines].join(' ').replace(/\s+/g, '');
  };
  /** The nodes that stand on one another: the sheet is laid out by estimated sizes */
  const overlaps = () => {
    const boxes = [...document.querySelectorAll('[data-node-canvas-node]')]
      .filter(node => node.getClientRects().length)
      .map(node => ({ id: node.dataset.nodeCanvasNode, box: node.getBoundingClientRect() }));
    return boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter(
          b =>
            a.box.left < b.box.right &&
            b.box.left < a.box.right &&
            a.box.top < b.box.bottom &&
            b.box.top < a.box.bottom
        )
        .map(b => `${a.id} and ${b.id} overlap`)
    );
  };
  const seen = [];
  for (const { id, wanted } of views) {
    const missing = () => wanted.filter(words => !shown(id).includes(words));
    await until('value', () => !missing().length).catch(() => undefined);
    seen.push(...missing().map(words => `${id} misses ${words} in ${shown(id)}`));
  }
  if (views.length) return { values: seen, overlaps: overlaps() };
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
      // A window read ahead of the whole value has no size: its bytes are what there is
      [...new Uint8Array(bytes.slice(0, size ?? undefined))]
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')
    );
  }
  return { values, overlaps: overlaps() };
}

/** What each view of a node's example has to show, without its spaces, and its marks apart */
function viewsOf({ nodes }) {
  return nodes
    .filter(({ category, value }) => category === 'monitor' && value)
    .map(({ id, value }) => ({
      id,
      wanted:
        value.form === 'hex'
          ? [value.text]
          : value.text
              .split('\n')
              .flatMap(line => line.split(/\s{2,}|[▾✓✗−+=·…“”{}"]|\bstarts with\b/))
              .map(words => words.replace(/\s+/g, ''))
              .filter(words => words && !/\.$/.test(words)),
    }));
}

const itemHex = item => ('hex' in item ? item.hex : Buffer.from(item.text).toString('hex'));

const wanted = ({ expect }) => {
  if (expect.outcome === 'error') return expect.error;
  return 'list' in expect
    ? JSON.stringify([expect.list.type, ...expect.list.items.map(itemHex)])
    : itemHex(expect.out);
};

/** What a step got as `wanted` writes it: a list's items are read from the list's own layout */
function given({ expect }, got = '') {
  if (!('list' in expect)) return got;
  const value = Buffer.from(got, 'hex');
  const info = readListTrailer(value.subarray(-LIST_TRAILER), value.length);
  if (!info) return `not a list: ${got}`;
  const items = Array.from({ length: info.count }, (_, i) => {
    const entry = entryOffset(info, i);
    const { offset, length } = itemRange(
      info,
      i,
      entry === null ? undefined : value.subarray(entry, entry + LIST_ENTRY)
    );
    return value.toString('hex', offset, offset + length);
  });
  return JSON.stringify([info.item, ...items]);
}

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
  let category;
  for (const { address, open, steps = [], drawing } of examples) {
    // An engine for each category: one engine keeps the results of every document, and in a
    // browser they leave XZ too little memory after a few hundred
    if (category !== (category = open.split('/')[0])) {
      await page.send('Page.navigate', { url: `${options.url}/help/en/?${category}` });
      const there = `location.search === '?${category}' && !!document.querySelector('[data-docs-kind]')`;
      for (let i = 0; i < 100; i++) {
        if (await page.evaluate(there).catch(() => false)) break;
        await sleep(200);
      }
    }
    const views = drawing ? viewsOf(drawing) : [];
    const { values: got, overlaps } = await page
      .evaluate(
        `(${run})(${JSON.stringify(address)}, ${JSON.stringify(open)}, ${JSON.stringify(steps)}, ${JSON.stringify(views)})`
      )
      .catch(error => ({ values: [String(error.message)], overlaps: [] }));
    const same = drawing
      ? !got.length
      : steps.every((step, i) => given(step, got[i]) === wanted(step));
    const right = same && !overlaps.length;
    if (!right) wrong++;
    console.log(`${right ? 'ok   ' : 'WRONG'} ${open}`);
    for (const overlap of overlaps) console.log(`      ${overlap}`);
    if (!same) console.log(`      expected ${steps.map(wanted)}\n      got      ${got}`);
  }
} finally {
  page.close();
  await browser.close();
}
console.log(
  wrong ? `${wrong} of ${examples.length} wrong` : `${examples.length} examples: all right`
);
process.exitCode = wrong ? 1 : 0;
