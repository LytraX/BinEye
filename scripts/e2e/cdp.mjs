// Shared helpers of the browser e2e scripts (scripts/e2e/README.md): launch or attach to Chrome,
// a minimal CDP page client (Node's global WebSocket and fetch), the helpers installed in the app
// page, the fixtures, and the per-node pixel comparison. See
// docs/en/architecture/sheets/calculator/EXPORT.md#testing.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_URL = `http://localhost:${process.env.BINEYE_DEV_PORT || 5173}`;
export const DEFAULT_CHROME = 'C:\\Program Files\\Google\\Chrome Beta\\Application\\chrome.exe';
/** The page's viewport: a 1584 × 1000 window, at device scale 1 so screenshots are CSS px */
export const VIEWPORT = { width: 1568, height: 900 };

const DOCUMENTS = 'src-shared/typescript/format/__fixtures__/export';
export const SCENES_DIR = join(
  ROOT,
  'src-app/features/tools/words/features/calculator/export/__fixtures__'
);

/** The fixture sheets: a scene fixture and a golden SVG each, and the e2e comparison */
export const FIXTURES = [
  { name: 'all-kinds', file: `${DOCUMENTS}/calculator-all-kinds.words.bineye`, sheet: 'calcAll' },
  { name: 'bits-1024', file: `${DOCUMENTS}/calculator-bits-1024.words.bineye`, sheet: 'calc1024' },
];
/** The empty calculator sheet: Export is disabled */
export const EMPTY_FIXTURE = {
  name: 'empty',
  file: `${DOCUMENTS}/calculator-empty.words.bineye`,
  sheet: 'calcEmpty',
};

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The app or its browser isn't there: whatever a script does next would fail as well */
export class NotThere extends Error {}

/** A port that nothing listens on at `host` */
export function freePort(host = '127.0.0.1') {
  return new Promise((ok, fail) => {
    const server = createServer().once('error', fail);
    server.listen(0, host, () => {
      const { port } = server.address();
      server.close(() => ok(port));
    });
  });
}

/** `--name value` and `--flag` options; unknown options are an error */
export function parseOptions(argv, spec) {
  const options = Object.fromEntries(
    Object.entries(spec).map(([k, v]) => [k, v === Boolean ? false : v])
  );
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([\w-]+)$/.exec(argv[i]);
    if (!m || !(m[1] in spec)) throw new Error(`Unknown option ${argv[i]}`);
    if (spec[m[1]] === Boolean) options[m[1]] = true;
    else if (i + 1 < argv.length) options[m[1]] = argv[++i];
    else throw new Error(`${argv[i]} needs a value`);
  }
  return options;
}

/** The fixtures named in `--fixture a,b` (all when empty) */
export function selectFixtures(names) {
  if (!names) return FIXTURES;
  return names.split(',').map(name => {
    const fixture = FIXTURES.find(f => f.name === name);
    if (!fixture) throw new Error(`Unknown fixture ${name} (${FIXTURES.map(f => f.name)})`);
    return fixture;
  });
}

async function json(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

/**
 * A browser to run in: Chrome launched with a scratch profile (deleted by `close`), or the one
 * listening on `port`, in a new tab (closed by `close`). `flags`: more of Chrome's own switches.
 */
export async function openBrowser({ port, chrome = DEFAULT_CHROME, headless = false, flags = [] }) {
  if (port) {
    const base = `http://127.0.0.1:${port}`;
    const tab = await json(`${base}/json/new?about:blank`, { method: 'PUT' });
    return {
      port: Number(port),
      target: tab,
      close: async () => {
        await fetch(`${base}/json/close/${tab.id}`).catch(() => {});
      },
    };
  }

  if (!existsSync(chrome)) throw new NotThere(`Chrome not found: ${chrome} (use --chrome <path>)`);
  const profile = mkdtempSync(join(tmpdir(), 'bineye-e2e-'));
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1584,1000',
    // An occluded or background window stops animation frames and the sheet never mounts
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    // Chrome would load its own parts from the network and leave them in the temp folder, and install
    // the extensions that this computer has for every profile
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-extensions',
    ...(headless ? ['--headless=new'] : []),
    ...flags,
    'about:blank',
  ];
  const child = spawn(chrome, args, { stdio: 'ignore' });
  const exited = new Promise(r => child.once('exit', r));

  const removeProfile = async () => {
    for (let i = 0; i < 20; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        return;
      } catch {
        await sleep(250); // Chrome's helper processes still hold files
      }
    }
    console.warn(`Could not delete the scratch profile ${profile}`);
  };

  let activePort;
  for (let i = 0; i < 100 && !activePort; i++) {
    await sleep(100);
    try {
      activePort = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    } catch {
      // not written yet
    }
  }
  if (!activePort) {
    child.kill();
    await exited;
    await removeProfile();
    throw new NotThere('Chrome did not open its debugging port');
  }

  const base = `http://127.0.0.1:${activePort}`;
  const target = (await json(`${base}/json/list`)).find(t => t.type === 'page');
  return {
    port: activePort,
    target,
    close: async () => {
      // Browser.close, not a kill, so Chrome shuts down cleanly
      try {
        const { webSocketDebuggerUrl } = await json(`${base}/json/version`);
        const ws = new WebSocket(webSocketDebuggerUrl);
        await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));
        ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
        await Promise.race([exited, sleep(10000)]);
      } catch {
        // It has ended by itself: its profile is still there
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await exited;
        await removeProfile();
      }
    },
  };
}

/** A CDP client of one page target */
export async function connectPage(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));
  let id = 0;
  const pending = new Map();
  let closing = false;
  ws.onclose = () => {
    // What a script leaves unanswered when it closes the page itself is no fault
    if (closing) return;
    for (const { fail } of pending.values()) fail(new NotThere('Chrome has closed'));
    pending.clear();
  };
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else ok(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((ok, fail) => {
      if (ws.readyState !== WebSocket.OPEN) throw new NotThere('Chrome has closed');
      const i = ++id;
      pending.set(i, { ok, fail });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  /** Evaluate an expression in the page (promises awaited) and return its JSON value */
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  /** A PNG screenshot (base64) of a clip in CSS px */
  const screenshot = async clip => {
    const r = await send('Page.captureScreenshot', {
      format: 'png',
      ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    });
    return r.data;
  };
  const close = () => {
    closing = true;
    ws.close();
  };
  return { send, evaluate, screenshot, close };
}

/**
 * Evaluated in the app page: defines `window.__e2e`. App modules are imported through the URL the
 * app loaded them with (Vite adds `?t=` after a hot reload), so they are the app's own instances.
 */
function pageHelpers() {
  async function mod(path) {
    const entry = performance
      .getEntriesByType('resource')
      .map(e => e.name)
      .filter(n => new URL(n).pathname === path)
      .pop();
    return import(entry ?? path);
  }

  /** The shown sheet's engine, from the React fiber of its container: a hidden tool keeps its own */
  function engine() {
    const containers = [...document.querySelectorAll('[data-node-canvas-container]')];
    let el = containers.find(c => c.getClientRects().length > 0) ?? containers[0];
    while (el) {
      const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
      if (key) {
        for (let f = el[key]; f; f = f.return) {
          const v = f.memoizedProps?.value;
          if (v && typeof v.measureNode === 'function' && typeof v.getNodeLayout === 'function') {
            return v;
          }
        }
      }
      el = el.parentElement;
    }
    return null;
  }

  const STORES = '/features/tools/words/stores/';
  const EXPORT = '/features/tools/words/features/calculator/export/';
  // The export's walker is the node canvas library's
  const CANVAS_EXPORT = '/features/node-canvas/export/';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  /** Open a document (its text) and show one of its sheets */
  async function loadDocument(text, sheetId) {
    const { parseDocument } = await mod(
      `/@fs/${window.__e2eRoot}/src-shared/typescript/format/words/parse.ts`
    );
    const actions = await mod(STORES + 'sheet-actions.ts');
    const views = await mod(STORES + 'view-state-store.ts');
    const result = parseDocument(text);
    if (!result.success) throw new Error('parse failed: ' + JSON.stringify(result.error));
    views.useViewStateStore.getState().setActiveSheet(sheetId);
    actions.openDocument(result.document);
    const name = result.document.sheets.find(s => s.id === sheetId)?.displayName;
    for (let i = 0; i < 80; i++) {
      await sleep(100);
      const shown = useCalculatorSheetId() === sheetId && engine();
      if (shown && (document.querySelector('[data-node-canvas-node]') || i > 20)) return true;
      if (i === 10) {
        [...document.querySelectorAll('[role=tab]')]
          .find(x => x.textContent.includes(name))
          ?.click();
      }
    }
    return false;
  }

  let calculatorStore = null;
  const useCalculatorSheetId = () => calculatorStore?.getState().sheetId;

  /** The shown sheet's node ids, from the document store */
  async function nodeIds() {
    const { useDocumentStore, selectCalculatorSheet } = await mod(STORES + 'document-store.ts');
    const sheet = selectCalculatorSheet(
      useDocumentStore.getState(),
      calculatorStore.getState().sheetId
    );
    return sheet.nodes.map(n => n.id);
  }

  async function setDragLock(on) {
    const { setCalculatorSetting } = await mod(STORES + 'words-settings.ts');
    setCalculatorSetting('dragLock', on);
  }

  /** Commit a viewport and wait until the canvases have re-rendered at its zoom */
  async function setViewport(viewport, commit = true) {
    engine().setViewport(viewport, commit ? undefined : { commit: false });
    await nextFrame();
    await sleep(commit ? 600 : 250);
  }

  /** Export through the app's pipeline: `{ svg }` or `{ png (data URL), scale }` */
  async function exportAs(format, scale = 1) {
    const { exportCalculatorSheet } = await mod(EXPORT + 'export-sheet.ts');
    const r = await exportCalculatorSheet(engine(), { format, scale });
    if (format === 'svg') return { svg: await r.blob.text() };
    const png = await new Promise(ok => {
      const f = new FileReader();
      f.onload = () => ok(f.result);
      f.readAsDataURL(r.blob);
    });
    return { png, scale: r.scale };
  }

  /** The scene as measured now (call after an export, which prepares the sheet) */
  async function scene() {
    const { measureScene } = await mod(CANVAS_EXPORT + 'measure-scene.ts');
    return measureScene(engine(), await nodeIds());
  }

  /** An export's image bounds: the scene's, plus the watermark's band every export draws */
  async function exportBounds(s) {
    return (await mod(CANVAS_EXPORT + 'watermark.ts')).exportBounds(s);
  }

  /** The node roots' world rects, in DOM order */
  function nodeRects() {
    const e = engine();
    return [...document.querySelectorAll('[data-node-canvas-node]')].map(el => ({
      id: el.dataset.nodeCanvasNode,
      ...e.getNodeRect(el.dataset.nodeCanvasNode),
    }));
  }

  /** The sheet container's box on screen */
  function containerRect() {
    const r = document.querySelector('[data-node-canvas-container]').getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  /** The toolbar's Export button: shown and disabled */
  function exportButton() {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Export');
    return b ? { disabled: b.disabled } : null;
  }

  const images = new Map();
  /** Decode a PNG (data URL) once, by name, for `diffTile` */
  async function putImage(name, src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    images.set(name, img);
    return [img.width, img.height];
  }

  function pixels(img, sx, sy, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#000';
    x.fillRect(0, 0, w, h);
    x.drawImage(img, sx, sy, w, h, 0, 0, w, h);
    return x.getImageData(0, 0, w, h).data;
  }

  /**
   * Compare a screenshot tile (base64 PNG) with the same region of each named image (top-left at
   * `sx`, `sy`): the number of pixels whose largest channel difference is above `threshold`
   */
  async function diffTile(shot, names, sx, sy, threshold) {
    const tile = new Image();
    tile.src = 'data:image/png;base64,' + shot;
    await tile.decode();
    const w = tile.width;
    const h = tile.height;
    const screen = pixels(tile, 0, 0, w, h);
    const bad = names.map(name => {
      const d = pixels(images.get(name), sx, sy, w, h);
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const m = Math.max(
          Math.abs(d[i] - screen[i]),
          Math.abs(d[i + 1] - screen[i + 1]),
          Math.abs(d[i + 2] - screen[i + 2])
        );
        if (m > threshold) n++;
      }
      return n;
    });
    return { pixels: w * h, bad };
  }

  async function init() {
    calculatorStore = (await mod(STORES + 'calculator-store.ts')).useCalculatorStore;
  }

  window.__e2e = {
    init,
    mod,
    engine,
    loadDocument,
    nodeIds,
    setDragLock,
    setViewport,
    exportAs,
    scene,
    exportBounds,
    nodeRects,
    containerRect,
    exportButton,
    putImage,
    diffTile,
    sleep,
  };
}

/** In the page: the store that the Words helpers use has loaded */
const WORDS_LOADED = `performance.getEntriesByType('resource')
  .some(e => e.name.includes('/stores/sheet-actions.ts'))`;

/**
 * Load a route of the app in the browser's page and install the page helpers. `loaded`: true in the
 * page once what the route shows is there, which it has `patience` milliseconds for
 */
export async function loadApp(
  page,
  { url = DEFAULT_URL, route = '/tools/words', loaded = WORDS_LOADED, patience = 20_000 } = {}
) {
  const { errorText } = await page.send('Page.navigate', { url: url + route });
  const until = Date.now() + patience;
  let ready = false;
  while (!errorText && !ready && Date.now() < until) {
    await sleep(200);
    ready = await page.evaluate(`document.readyState === 'complete' && ${loaded}`).catch(error => {
      if (error instanceof NotThere) throw error;
      return false;
    });
  }
  if (!ready) throw new NotThere(`The app did not load from ${url} (is the dev server running?)`);
  await page.evaluate(`window.__e2eRoot = ${JSON.stringify(ROOT.replace(/\\/g, '/'))}`);
  await page.evaluate(`(${pageHelpers.toString()})(); __e2e.init()`);
}

/** Light or dark, as the page's system says it: a profile that chose neither follows it */
export const systemMode = (page, mode) =>
  page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: mode }],
  });

/**
 * Open the app in the browser's page at a fixed viewport, with the page helpers installed. Returns
 * the page client; `close` closes it and the browser (or the tab). `mode`: the system's.
 */
export async function openApp({ url = DEFAULT_URL, mode = 'dark', ...browserOptions }) {
  const browser = await openBrowser(browserOptions);
  let page;
  try {
    page = await connectPage(browser.target);
    await page.send('Emulation.setDeviceMetricsOverride', {
      ...VIEWPORT,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await systemMode(page, mode);
    await loadApp(page, { url });
  } catch (e) {
    page?.close();
    await browser.close();
    throw e;
  }
  return {
    ...page,
    close: async () => {
      page.close();
      await browser.close();
    },
  };
}

/** Load a fixture document and show its sheet with Drag Lock on, at zoom 100 % */
export async function loadFixture(page, fixture) {
  const text = readFileSync(join(ROOT, fixture.file), 'utf8');
  const shown = await page.evaluate(
    `__e2e.loadDocument(${JSON.stringify(text)}, ${JSON.stringify(fixture.sheet)})`
  );
  if (!shown) throw new Error(`${fixture.name}: the sheet ${fixture.sheet} was not shown`);
  await page.evaluate(`__e2e.setDragLock(true)`);
  await sleep(500);
}
