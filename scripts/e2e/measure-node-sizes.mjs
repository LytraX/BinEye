/**
 * Measures each kind of BitsMixer node as the canvas draws it new, at zoom 100 %: its size and
 * the height of each port. Writes them to `edit/measured-node-sizes.json`, which
 * `measured-node-sizes.test.ts` compares with the size a node is given before it is drawn
 * (`estimatedSize`). Run it again after a change to how a node is drawn:
 *
 *   BINEYE_DEV_PORT=5610 node scripts/e2e/measure-node-sizes.mjs [--port N] [--headless]
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const OPS = join(ROOT, 'src-shared/ops');

/** Every op's spec, but those no node shows (they run for a view or a node of its own) */
const specs = readdirSync(OPS, { recursive: true })
  .filter(file => /[\\/]op\.json$/.test(file))
  .map(file => JSON.parse(readFileSync(join(OPS, file), 'utf8')))
  .filter(spec => !spec.internal)
  .sort((a, b) => (a.id < b.id ? -1 : 1));

const text = value => ({ kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value });
const hex = value => ({ ...text(value), form: 'hex' });
const SENTENCE = 'The quick brown fox jumps over the lazy dog, and comes back for the hen. ';
const BASE64 = 'eJzLSM3JyVcozy/KSVEEABxJBD4'.repeat(40);

const file = (name, size, path) => ({
  kind: 'file',
  kindVersion: 1,
  name,
  ...(path ? { mode: 'linked', path, fingerprint: { size } } : { mode: 'embedded', size }),
});
const LONG_NAME = 'The quarterly export of every reading, checked and signed (final).csv';
const pin = (n, name) => ({ id: `p${n}`, name, path: `$[${n}]`, type: 'bytes' });

const port = (id, kind, name, valueType, order = 0) => ({
  id,
  x: 0,
  y: 0,
  kind,
  raw: {
    id,
    type: kind,
    x: 0,
    y: 0,
    name,
    port: `${kind === 'chainInput' ? 'i' : 'o'}${order + 1}`,
    order,
    valueType,
  },
});
const op = (id, name) => {
  const { params } = specs.find(spec => spec.id === name);
  return {
    id,
    x: 300,
    y: 0,
    kind: 'op',
    op: name,
    params: Object.fromEntries(params.map(p => [p.id, p.default])),
  };
};
const CHAINS = {
  'chain, one port': { nodes: [port('a', 'chainInput', 'Text', 'text')] },
  'chain, several ports': {
    nodes: [
      port('a', 'chainInput', 'Key', 'bytes'),
      port('b', 'chainInput', 'Message', 'text', 1),
      op('x', 'bits.logic.xor'),
      op('y', 'text.case.change'),
      port('c', 'chainOutput', 'Sealed', 'bytes'),
      port('d', 'chainOutput', 'Shown', 'text', 1),
    ],
    params: [
      { id: 'p1', targets: [{ node: 'x', param: 'key' }], name: 'The key they share' },
      { id: 'p2', targets: [{ node: 'y', param: 'to' }], name: 'Case' },
    ],
  },
  'chain, no ports': { nodes: [op('x', 'bits.logic.xor')] },
  'chain, long name': {
    name: 'Reads the header of a captured packet and gives its fields',
    nodes: [port('a', 'chainInput', 'Text', 'text'), port('c', 'chainOutput', 'Out', 'text')],
  },
};

/**
 * The nodes measured, besides every op with its defaults: a chain's own Input and Output show only
 * on the chain's sheet. `source` is what the node holds, in `state` (read, unless it says another),
 * `set` the node's own fields over a new one's; `wired`: a list reaches it
 */
const CASES = {
  file: { node: { kind: 'file' } },
  'file, in the sheet': { node: { kind: 'file' }, source: file('data.bin', 1234) },
  'file, a long name': { node: { kind: 'file' }, source: file(LONG_NAME, 123456789) },
  'file, linked': {
    node: { kind: 'file' },
    source: file('capture.pcap', 52428800, { relative: 'in/capture.pcap' }),
  },
  'file, its link not found': {
    node: { kind: 'file' },
    source: file('capture.pcap', 52428800, { relative: 'in/capture.pcap' }),
    state: 'missing',
  },
  'file, a link the browser lost': {
    node: { kind: 'file' },
    source: file('capture.pcap', 52428800, { relative: null }),
    state: 'unsupported-here',
    detail: 'pickAgain',
  },
  'file, a long name the browser lost': {
    node: { kind: 'file' },
    source: file(LONG_NAME, 52428800, { relative: null }),
    state: 'unsupported-here',
    detail: 'pickAgain',
  },
  input: { node: { kind: 'input' } },
  'input, short text': { node: { kind: 'input' }, source: text('Hello, world') },
  'input, long text': { node: { kind: 'input' }, source: text(SENTENCE.repeat(30)) },
  'input, lines of text': { node: { kind: 'input' }, source: text('one\ntwo\nthree\nfour\n') },
  'input, text that wraps': { node: { kind: 'input' }, source: text(SENTENCE.repeat(4)) },
  'input, one long word': { node: { kind: 'input' }, source: text(BASE64) },
  'input, short hex': { node: { kind: 'input' }, source: hex('48656c6c6f') },
  'input, hex': {
    node: { kind: 'input' },
    source: hex('00112233445566778899aabbccddeeff'.repeat(5)),
  },
  'input, long hex': { node: { kind: 'input' }, source: hex('0123456789abcdef'.repeat(200)) },
  'input, bytes that are no text': {
    node: { kind: 'input' },
    source: { ...hex('ff00fe8081'), view: 'text' },
  },
  'input, text as hex': {
    node: { kind: 'input' },
    source: { ...text(SENTENCE), view: 'hex' },
  },
  'input, its own size': {
    node: { kind: 'input' },
    source: text(SENTENCE.repeat(30)),
    set: { width: 420, height: 330 },
  },
  'input, its own size, hex': {
    node: { kind: 'input' },
    source: hex('0123456789abcdef'.repeat(100)),
    set: { width: 420, height: 330 },
  },
  'input, its own size, short': {
    node: { kind: 'input' },
    source: text('Hello'),
    set: { width: 420, height: 330 },
  },
  'input.number': { node: { kind: 'input.number' } },
  'input.list': { node: { kind: 'input.list' } },
  secret: { node: { kind: 'secret' } },
  variables: { node: { kind: 'variables' } },
  'variables, several environments': {
    node: { kind: 'variables' },
    set: {
      definition: {
        ...{ id: 'servers', name: 'Servers', picked: 'here' },
        variables: ['proto', 'root', 'path'].map(name => ({ id: name, name })),
        environments: [
          { id: 'here', name: 'This computer', values: { proto: 'http', root: 'localhost' } },
          { id: 'there', name: 'The server', values: {} },
        ],
      },
    },
  },
  request: { node: { kind: 'request.http' } },
  'request, its redirects': {
    node: { kind: 'request.http' },
    set: { options: { follow: true, limit: 60, keep: 16 } },
  },
  'request, after another one': {
    node: { kind: 'request.http' },
    set: { address: 'https://example.com/{{id}}' },
    isAfter: true,
  },
  'request, with names': {
    node: { kind: 'request.http' },
    set: { address: 'https://{{server}}/{{id}}' },
  },
  'input.list, lines': {
    node: { kind: 'input.list' },
    source: text('one\ntwo\nthree\nfour\nfive'),
  },
  'input.list, many lines': { node: { kind: 'input.list' }, source: text('line\n'.repeat(40)) },
  'input.list, its own size': {
    node: { kind: 'input.list' },
    source: text('one\ntwo'),
    set: { width: 420, height: 300 },
  },
  'input.list, numbers': {
    node: { kind: 'input.list' },
    source: text('1\n2'),
    set: { itemType: 'number' },
  },
  reroute: { node: { kind: 'reroute' } },
  'monitor.hex': { node: { kind: 'monitor.hex' } },
  'monitor.text': { node: { kind: 'monitor.text' } },
  'monitor.tree': { node: { kind: 'monitor.tree' } },
  'monitor.tree, a value': { node: { kind: 'monitor.tree' }, wired: true },
  'monitor.tree, a pin': {
    node: { kind: 'monitor.tree' },
    set: { pins: [pin(1, 'item 1')] },
    wired: true,
  },
  'monitor.tree, pins': {
    node: { kind: 'monitor.tree' },
    set: { pins: [pin(1, 'item 1'), pin(2, 'item 2'), pin(3, 'a name'), pin(4, 'item 4')] },
  },
  'monitor.tree, its own size': {
    node: { kind: 'monitor.tree' },
    set: { pins: [pin(1, 'item 1'), pin(2, 'item 2')], width: 640, height: 250 },
  },
  'monitor.check': { node: { kind: 'monitor.check' } },
  tree: { node: { kind: 'tree' } },
  'monitor.entropy': { node: { kind: 'monitor.entropy' } },
  'monitor.diff': { node: { kind: 'monitor.diff' } },
  'monitor.report': { node: { kind: 'monitor.report' } },
  'monitor.image': { node: { kind: 'monitor.image' } },
  'monitor.save': { node: { kind: 'monitor.save' } },
  'op, a long key': {
    node: {
      kind: 'op',
      op: 'bits.logic.xor',
      params: { key: { hex: '0123456789abcdef'.repeat(5) } },
    },
  },
  ...Object.fromEntries(
    Object.entries({
      'a long text': SENTENCE,
      'a text of one line': 'two words, then',
      'words that break early': 'internationalization internationalisation uncharacteristically',
      'a word longer than a line': `a key: ${'0123456789abcdef'.repeat(4)} end`,
      'a text without spaces': 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
      'a text longer than its field shows': SENTENCE.repeat(15),
      'a text of many lines': 'a line\n'.repeat(20),
    }).map(([name, find]) => [
      `op, ${name}`,
      { node: { kind: 'op', op: 'text.replace.literal', params: { find } } },
    ])
  ),
  'op, a long date pattern': {
    node: {
      kind: 'op',
      op: 'date.text.format',
      params: { pattern: "EEEE d MMMM yyyy 'at' HH:mm:ss.SSS XXX" },
    },
  },
  ...Object.fromEntries(Object.entries(CHAINS).map(([name, chain]) => [name, { chain }])),
  ...Object.fromEntries(specs.map(({ id }) => [id, { node: { kind: 'op', op: id } }])),
  ...Object.fromEntries(
    specs
      .filter(spec => spec.params.some(p => p.advanced))
      .map(({ id }) => [
        `${id}, all options`,
        { node: { kind: 'op', op: id }, set: { advanced: true } },
      ])
  ),
};

/** Evaluated in the page: adds each node alone, measures it once drawn, and takes it away */
async function measureIn(cases) {
  const bitsmixer = '/features/tools/bitsmixer/stores';
  const store = name => {
    const path = `${bitsmixer}/${name}.ts`;
    const entry = performance
      .getEntriesByType('resource')
      .map(e => e.name)
      .filter(n => new URL(n).pathname.endsWith(path))
      .pop();
    return import(entry ?? path);
  };
  const { useSheetStore } = await store('sheet-store');
  const { useSourceStore } = await store('source-store');
  const { newDefinition } = await store('chain-actions');
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const out = {};
  const hold = (ref, state = 'ready', detail) => {
    const id = useSourceStore.getState().newId();
    const bytes =
      ref.kind === 'file'
        ? '00'
        : ref.form === 'hex'
          ? ref.value
          : [...new TextEncoder().encode(ref.value)]
              .map(b => b.toString(16).padStart(2, '0'))
              .join('');
    useSourceStore.getState().put(id, {
      ref: { id, ...ref },
      state,
      ...(detail ? { detail } : {}),
      value: state === 'ready' ? { hex: bytes } : null,
      size: ref.size ?? ref.fingerprint?.size ?? bytes.length / 2,
    });
    return id;
  };
  const setNode = (id, own) =>
    useSheetStore.setState(s => ({
      nodes: s.nodes.map(n => (n.id === id ? { ...n, ...own } : n)),
    }));
  for (const [name, one] of Object.entries(cases)) {
    const { node: plain, chain, source, set, wired, isAfter, state, detail } = one;
    let node = plain;
    if (chain) {
      const version = {
        ...newDefinition({ nodes: chain.nodes, edges: [] }, chain.name ?? 'Seal', {}),
        // Not a new one each time, so that a chain's line changes with its drawing alone
        id: `ch-${'0'.repeat(32)}`,
      };
      node = {
        kind: 'chain',
        version: chain.params ? { ...version, params: chain.params } : version,
        uses: [],
      };
    }
    const id = useSheetStore.getState().addNode(node, { x: 40, y: 40 });
    setNode(id, { ...set, ...(source ? { source: hold(source, state, detail) } : {}) });
    let from = null;
    if (wired) {
      from = useSheetStore.getState().addNode({ kind: 'input.list' }, { x: 40, y: 700 });
      const lines = { kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'a\nb' };
      setNode(from, { source: hold(lines) });
      useSheetStore.getState().connect({ node: from, port: 'out' }, { node: id, port: 'in' });
    }
    if (isAfter) {
      from = useSheetStore.getState().addNode({ kind: 'request.http' }, { x: 40, y: 700 });
      useSheetStore.getState().connect({ node: from, port: 'out' }, { node: id, port: 'slot:id' });
    }
    // Drawn, and the same size for a number of frames: its own measuring (a field's rows) is done
    let el = null;
    let last = '';
    for (let i = 0, same = 0; i < 300 && same < 15; i++) {
      await frame();
      el = document.querySelector(`[data-node-canvas-node="${id}"]`);
      // Its value is there once its items are counted, and the line about pins (or the pins) is
      // under it only with the items shown: a busy computer draws the count some frames before
      const shown = part => el?.querySelector(part);
      if (wired && !(shown('[data-bm-tree-count]') && shown('[data-bm-pins-hint], [data-bm-pins]')))
        continue;
      const now = el ? `${el.offsetWidth} ${el.offsetHeight}` : '';
      same = now && now === last ? same + 1 : 0;
      last = now;
    }
    if (!el) throw new Error(`${name}: not drawn`);
    const zoom = el.getBoundingClientRect().width / el.offsetWidth;
    const top = el.getBoundingClientRect().top;
    const dots = [...document.querySelectorAll(`[data-node-id="${id}"]:not([data-socket])`)];
    const ports = {};
    for (const dot of dots) {
      const r = dot.getBoundingClientRect();
      ports[dot.dataset.pointId] = Math.round((r.top + r.height / 2 - top) / zoom);
    }
    out[name] = {
      node,
      ...(source ? { source } : {}),
      ...(set ? { set } : {}),
      ...(isAfter ? { isAfter } : {}),
      width: el.offsetWidth,
      height: el.offsetHeight,
      ports,
    };
    useSheetStore.getState().removeNode(id);
    if (from) useSheetStore.getState().removeNode(from);
    await frame();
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
  // The app's own modules are found by the addresses it loaded them from: more than the 250 kept
  await page.send('Page.enable');
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'performance.setResourceTimingBufferSize(20000)',
  });
  await page.send('Page.navigate', { url: `${options.url ?? DEFAULT_URL}/tools/bitsmixer` });
  let ready = false;
  for (let i = 0; i < 300 && !ready; i++) {
    await sleep(200);
    ready = await page
      .evaluate(`document.querySelector('[data-node-canvas-container]') !== null`)
      .catch(() => false);
  }
  if (!ready) throw new Error('The BitsMixer sheet did not show');
  await page.evaluate('document.fonts.ready.then(() => true)');
  // The document of the last session comes after the sheet, and would replace the first node
  await sleep(1500);
  const sizes = await page.evaluate(`(${measureIn.toString()})(${JSON.stringify(CASES)})`);
  // A line each, so that a change to one node's drawing is a line of the diff
  const lines = Object.entries(sizes).map(
    ([name, size]) => `  ${JSON.stringify(name)}: ${JSON.stringify(size)}`
  );
  writeFileSync(OUT, `{\n${lines.join(',\n')}\n}\n`);
  console.log(`${lines.length} nodes measured`);
} finally {
  page.close();
  await browser.close();
}
