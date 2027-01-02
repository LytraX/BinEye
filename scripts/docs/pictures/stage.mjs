// A scene of the guides' pictures in the app's page: its document opened, its steps done with real
// input, and its part of the page taken once nothing in it moves any more.

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { connectPage, loadApp, openBrowser, sleep } from '../../e2e/cdp.mjs';
import { exportSheet } from '../../e2e/export-sheet.mjs';
import { PICTURE_SCALE } from './files.mjs';

const TOOLS = {
  words: { route: '/tools/words' },
  bitsmixer: { route: '/tools/bitsmixer', loaded: '!!window.__bitsmixer' },
};

/** The app's window. A scene whose layout depends on its width has its own */
const WINDOW = { width: 1800, height: 1100 };
/** The room around the nodes in a picture */
const MARGIN = 16;
/** A picture is taken once this many looks in a row were the same */
const LOOKS = 3;
const LOOK_EVERY = 120;
/** For the slowest: a gigabyte through a hash, on one thread */
const LONGEST = 90_000;

/** In the page: what the steps need, as `window.__scene` */
function sceneHelpers() {
  const shown = element => element.getClientRects().length > 0;
  const words = element => (element.innerText ?? element.textContent).replace(/\s+/g, ' ').trim();
  const node = title => {
    const found = [...document.querySelectorAll('[data-node-canvas-node]')].filter(
      n => shown(n) && words(n.querySelector('[data-node-canvas-title]') ?? n) === title
    );
    if (found.length !== 1) throw new Error(`${found.length} nodes are called "${title}"`);
    return found[0];
  };
  /** The one element in sight that `selector` finds, in the node `within`, with the text `says` */
  const find = (selector, { within, says } = {}) => {
    const all = [...(within ? node(within) : document).querySelectorAll(selector)];
    const found = all.find(e => shown(e) && (says === undefined || words(e) === says));
    if (!found) throw new Error(`nothing to see for ${selector} ${says ?? ''} ${within ?? ''}`);
    return found;
  };
  const box = element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };

  async function openWords(base64) {
    const { mod } = window.__e2e;
    const { parseDocument } = await mod(
      `/@fs/${window.__e2eRoot}/src-shared/typescript/format/words/parse.ts`
    );
    const { openDocument } = await mod('/features/tools/words/stores/sheet-actions.ts');
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const read = parseDocument(new TextDecoder().decode(bytes));
    if (!read.success) throw new Error(`the document wasn't read: ${JSON.stringify(read.error)}`);
    openDocument(read.document);
  }

  async function openBitsMixer(base64, name) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    await window.__bitsmixer.openRequest({
      file: new File([bytes], name),
      handle: null,
      asked: true,
    });
  }

  /** What the engine has at the outputs named in a request, by node and port; null: it's covered */
  async function valuesIn(request) {
    const client = await window.__bitsmixer.runtime.engineClient();
    const values = new Map();
    for (const [, node, port] of JSON.stringify(request).matchAll(
      /"node":"(.+?)","port":"(.+?)"/g
    )) {
      const read = client.request(node, port, 0, 65536, {}).result;
      const value = await read.catch(() => null);
      values.set(`${node} ${port}`, value && new Uint8Array(value.bytes.slice(0, value.size)));
    }
    return values;
  }

  /** The page sends its requests to a stand-in, as the desktop app does to its host: nothing goes out */
  async function answerRequests(replies) {
    const { fakeRequests } = await window.__e2e.mod(
      `/@fs/${window.__e2eRoot}/src-shared/typescript/tools/bitsmixer/requests-test-utils.ts`
    );
    const sentAt = new Date().setHours(9, 14, 30);
    let took = 0;
    let values;
    let secrets;
    const host = fakeRequests({
      answer: ({ address }) => {
        const reply = replies[address];
        if (!reply) throw new Error(`the scene has no reply of ${address}`);
        took = Object.values(reply.times ?? {}).reduce((sum, ms) => sum + ms, 0);
        return reply;
      },
      nodeValue: (node, port) => {
        const value = values.get(`${node} ${port}`);
        return value ? { value } : { value: 'covered', madeWith: secrets };
      },
      // Asked as it's sent, and again once it has the answer
      now: () => {
        const at = sentAt + took;
        took = 0;
        return at;
      },
    });
    window.bmRequests = async call => {
      if (call.op === 'send') {
        values = await valuesIn(call.request);
        secrets = Object.keys(call.secrets);
      }
      return host.bmRequests(call);
    };
  }

  /** The canvas moved so that its nodes, at 100 %, start at `x`, `y` of the sheet's place on the screen */
  async function place(x, y) {
    const engine = window.__e2e.engine();
    const rects = [...document.querySelectorAll('[data-node-canvas-node]')]
      .filter(shown)
      .map(n => engine.getNodeRect(n.dataset.nodeCanvasNode));
    await window.__e2e.setViewport({
      x: Math.round(x - Math.min(...rects.map(r => r.x))),
      y: Math.round(y - Math.min(...rects.map(r => r.y))),
      zoom: 1,
    });
  }

  /** These nodes and the wires that end on them, left out of the picture */
  function leaveOut(titles) {
    const engine = window.__e2e.engine();
    const nodes = titles.map(node);
    const rects = nodes.map(n => engine.getNodeRect(n.dataset.nodeCanvasNode));
    // A wire ends in the middle of its port, on the node's edge
    const on = ({ x, y }) =>
      rects.some(
        r => x > r.x - 2 && x < r.x + r.width + 2 && y > r.y - 2 && y < r.y + r.height + 2
      );
    for (const path of document.querySelectorAll('[data-node-canvas-edges] path')) {
      const length = path.getTotalLength();
      if (length && (on(path.getPointAtLength(0)) || on(path.getPointAtLength(length))))
        path.style.visibility = 'hidden';
    }
    for (const n of nodes) n.style.visibility = 'hidden';
  }

  /** Why a picture taken now would be of something unfinished, or null */
  function waitsFor() {
    if (document.fonts.status !== 'loaded') return 'the fonts';
    if (location.pathname !== '/tools/bitsmixer') return null;
    const { runtime, useDocStore, useEngineStore, useSourceStore } = window.__bitsmixer;
    const { problem } = useEngineStore.getState();
    if (problem) throw new Error(`the engine: ${problem.message ?? problem.kind}`);
    const { message, busy } = useDocStore.getState();
    if (message?.kind === 'error') throw new Error(message.text);
    const files = Object.values(useSourceStore.getState().sources);
    if (files.some(({ state }) => state === 'resolving')) return 'a file';
    const unread = files.find(({ state }) => state !== 'ready');
    if (unread) throw new Error(`a file wasn't read: ${unread.ref.name ?? unread.ref.id}`);
    return runtime.working || busy ? 'the engine' : null;
  }

  /** Where the shown sheet's nodes are, without the ones left out */
  const nodes = () =>
    [...document.querySelectorAll('[data-node-canvas-node]')]
      .filter(n => shown(n) && n.style.visibility !== 'hidden')
      .map(box);

  function still(css) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  }

  window.__scene = {
    answerRequests,
    box,
    find,
    leaveOut,
    nodes,
    openBitsMixer,
    openWords,
    place,
    still,
    waitsFor,
  };
}

/**
 * The graphics card draws the same page with other pixels at some rounded corners from look to look.
 * Text without the coloured edges that fit one screen's pixels only
 */
const FLAGS = ['--disable-gpu', '--disable-lcd-text'];

/** Nothing that moves by itself, and no caret: a picture has the same pixels every time */
const STILL = `*, *::before, *::after {
  animation: none !important;
  transition: none !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}`;

/** What a scene's steps do in the app, with real input */
function appOf(page, size) {
  const call = (name, ...args) =>
    page.evaluate(`window.__scene.${name}(${args.map(a => JSON.stringify(a)).join(', ')})`);
  const box = (selector, options = {}) =>
    page.evaluate(
      `__scene.box(__scene.find(${JSON.stringify(selector)}, ${JSON.stringify(options)}))`
    );
  const mouse = (type, at, more = {}) =>
    page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...more });
  const pressAt = async (at, times = 1) => {
    await mouse('mouseMoved', at);
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount });
      await mouse('mouseReleased', at, { button: 'left', clickCount });
    }
    await sleep(300);
  };
  const press = async (selector, { times, ...options } = {}) => {
    const { x, y, width, height } = await box(selector, options);
    await pressAt({ x: x + width / 2, y: y + height / 2 }, times);
  };
  return {
    /** Where the first such element in sight is: `within` a node by its title, `says` its text */
    box,
    /** A press on it, or as many `times` */
    press,
    /** Types a text where the caret is, and takes it with Enter */
    enter: async text => {
      await page.send('Input.insertText', { text });
      for (const type of ['keyDown', 'keyUp'])
        await page.send('Input.dispatchKeyEvent', {
          type,
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          ...(type === 'keyDown' ? { text: '\r' } : {}),
        });
      await sleep(300);
    },
    /** Selects a node by a press on its title */
    select: title => press('[data-node-canvas-title]', { within: title }),
    /** A press on the sheet where nothing is: no node stays selected */
    leave: () => pressAt({ x: size.width - 40, y: 200 }),
    /** Moves the canvas: its nodes start at `x`, `y` of the sheet */
    place: (x, y) => call('place', x, y),
    call,
    mouse,
  };
}

/** The part of the page around boxes, in whole pixels */
export function around(boxes, margin = MARGIN) {
  const x = Math.floor(Math.min(...boxes.map(b => b.x)) - margin);
  const y = Math.floor(Math.min(...boxes.map(b => b.y)) - margin);
  return {
    x,
    y,
    width: Math.ceil(Math.max(...boxes.map(b => b.x + b.width)) + margin) - x,
    height: Math.ceil(Math.max(...boxes.map(b => b.y + b.height)) + margin) - y,
  };
}

/** The picture of `part` of the page, once it stays as it is */
async function takeStill(page, part) {
  const until = Date.now() + LONGEST;
  let last;
  for (let same = 0; ; await sleep(LOOK_EVERY)) {
    const waits = await page.evaluate('__scene.waitsFor()');
    if (Date.now() > until) throw new Error(`it didn't come to rest: ${waits ?? 'it still moves'}`);
    if (waits) {
      same = 0;
      continue;
    }
    const png = await page.screenshot(part);
    same = png === last ? same + 1 : 1;
    last = png;
    if (same === LOOKS) return Buffer.from(png, 'base64');
  }
}

/**
 * Before the app's own code, in the page: what one scene did isn't there for the next one. With
 * nothing chosen, the app is as light or dark as the system the page says it has
 */
function startAnew() {
  if (origin === 'null') return;
  localStorage.clear();
  sessionStorage.clear();
}

/** A headless browser for scenes, on the app at `url` */
export async function openStage({ url, chrome }) {
  const browser = await openBrowser({ chrome, headless: true, flags: FLAGS });
  let page;
  const close = async () => {
    page?.close();
    await browser.close();
  };
  try {
    page = await connectPage(browser.target);
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${startAnew})()` });
  } catch (error) {
    await close();
    throw error;
  }
  return { close, take: options => take(page, { url, ...options }) };
}

/** A scene's picture as a PNG, from an app that starts anew */
async function take(page, { document, scene, mode, url }) {
  const tool = document.endsWith('.words.bineye') ? 'words' : 'bitsmixer';
  const window = { ...WINDOW, ...scene.window };
  await page.send('Emulation.setDeviceMetricsOverride', {
    ...window,
    deviceScaleFactor: PICTURE_SCALE,
    mobile: false,
  });
  await page.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: mode },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  });
  // The database can go once the page that uses it has gone
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Storage.clearDataForOrigin', { origin: url, storageTypes: 'indexeddb' });
  await loadApp(page, { url, patience: LONGEST, ...TOOLS[tool] });
  await page.evaluate(`(${sceneHelpers})()`);
  await page.evaluate(`__scene.still(${JSON.stringify(STILL)})`);

  const app = appOf(page, window);
  if (scene.replies) await app.call('answerRequests', scene.replies);
  const bytes = readFileSync(document).toString('base64');
  if (tool === 'words') await app.call('openWords', bytes);
  else await app.call('openBitsMixer', bytes, basename(document));
  await sleep(500);
  if (scene.sheet) await app.press('[data-sheet-tab]', { says: scene.sheet });
  // The picture's edge lies clear of the toolbar's and the window's
  const start = (scene.margin ?? MARGIN) + 8;
  if ((await app.call('nodes')).length) await app.place(start, start);
  await takeStill(page);
  await scene.steps?.(app);

  if (scene.exported) {
    const { png } = await page.evaluate(`(${exportSheet})('${tool}', ${PICTURE_SCALE})`);
    return Buffer.from(png, 'base64');
  }
  // Nothing under the pointer
  await app.mouse('mouseMoved', { x: window.width - 1, y: window.height - 1 });
  if (scene.without) await app.call('leaveOut', scene.without);
  const nodes = await app.call('nodes');
  const part = scene.part ? await scene.part(app, nodes) : around(nodes, scene.margin);
  return takeStill(page, part);
}
