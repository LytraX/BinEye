// The scenes of the guides' pictures (docs/en/architecture/DOCS.md#a-guides-picture), each by the
// path of its picture under docs/en/guides. A scene's document lies beside this file under the same
// path, and holds all that a document can hold. A scene says the rest:
//
//   sheet    the name of the sheet to show: the first one unless it says so
//   steps    what is done in the app after the document is open
//   part     the part of the page to take: all nodes with a margin around them unless it says so
//   margin   another margin around the nodes
//   without  the titles of nodes that the picture needs but doesn't show, left out with their wires
//   window   another size of the app's window
//   exported the picture is the app's own export of the sheet
//   replies  what a request gets when a step presses its Send, by its address. Nothing is sent

import { around } from './stage.mjs';

/** The rows of a number sheet are as wide as its window: this gives a picture's text its usual size */
const NARROW = { width: 865 };

/** Beside the monitor sidebar, the sheet's part from *Export* on has room for one node */
const SIDEBAR = { width: 1617 };

const JSON_REPLY = { 'Content-Type': 'application/json' };
const TIMES = { name: 12, connect: 22, tls: 38, send: 1, wait: 110, receive: 1 };
/** What a login and the basket after it get */
const SHOP = {
  'https://shop.example.com/login': {
    headers: { ...JSON_REPLY, 'Set-Cookie': 'session=blue-kettle-42-blue; HttpOnly; Secure' },
    times: TIMES,
    body: '{"user":"alex"}',
  },
  'https://shop.example.com/basket': {
    headers: JSON_REPLY,
    times: TIMES,
    body: '{"items":[]}',
  },
};

/** Sends a node's request and answers the question, as its document came from a file */
async function sendOnce(app, title) {
  await app.press('button', { within: title, says: 'Send' });
  await app.press('button', { says: 'Send once' });
}

/** A number sheet with its first number in use, and its rows of these widths */
const numbers = (...widths) => ({
  steps: app => app.press(`[data-bits="${widths[0]}"] input`),
  part: async app => {
    const rows = widths.map(bits => app.box(`[data-bits="${bits}"][data-type="integer"]`));
    return around(await Promise.all(rows), 6);
  },
});

export const SCENES = {
  'app/export-a-picture': { exported: true },
  'app/files-tabs-undo': {
    steps: async app => {
      await app.press('[data-sheet-tab-add]');
      await app.press('[role="menuitem"]', { says: 'Calculator Sheet' });
    },
    part: async app => {
      const start = await app.box('button', { says: 'New' });
      return { x: start.x - 4, y: 0, width: 520, height: 76 };
    },
  },
  'app/limits-and-memory': {},
  'app/what-bineye-is-for': { sheet: 'Calculator A' },
  'bitsmixer/chains': {},
  'bitsmixer/compare-and-check': {},
  'bitsmixer/diff': {},
  'bitsmixer/errors': {},
  'bitsmixer/first-sheet': { margin: 24 },
  'bitsmixer/formats-and-detect': {
    steps: app => app.press('button', { within: 'Base64 decode', says: 'GZIP' }),
    part: async (app, nodes) =>
      around([...nodes, await app.box('[aria-label="Detected formats"]')]),
  },
  'bitsmixer/frame-by-frame': {
    margin: 20,
    steps: async app => {
      await app.press('[aria-label="The next item"]', { within: 'Image view' });
      await app.press('[aria-label="The next item"]', { within: 'Image view' });
      await app.leave();
    },
  },
  'bitsmixer/inside-a-picture': { margin: 20 },
  'bitsmixer/inputs-and-files': {},
  'bitsmixer/lists': {},
  'bitsmixer/monitor-sidebar': {
    window: SIDEBAR,
    // The two views lie outside the picture, where only their wires show
    steps: async app => {
      await app.press('[data-monitor-sidebar-toggle]');
      await app.select('Hex view');
      await app.press('[data-tab-pin]');
      await app.select('Tree view');
      await app.press('[role="tab"]', { says: 'Hex view' });
      await app.place(-166, 31);
    },
    part: async app => {
      const { x, y } = await app.box('button', { says: 'Export' });
      return { x: x - 8, y: y - 3, width: SIDEBAR.width - x + 8, height: 490 };
    },
  },
  'bitsmixer/one-pixel': {
    margin: 20,
    without: ['Input', 'Make image'],
    // The heart's pixel 3, 4, eight in the picture's width: the first press selects the node
    steps: async app => {
      const view = await app.box('[data-bm-image-canvas]');
      const side = Math.min(view.width, view.height) / 8;
      const at = { x: view.x + view.width / 2 - side / 2, y: view.y + view.height / 2 + side / 2 };
      for (let click = 0; click < 2; click++) {
        await app.mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 });
        await app.mouse('mouseReleased', at, { button: 'left', clickCount: 1 });
      }
      await app.mouse('mouseMoved', { x: view.x, y: view.y - 200 });
    },
  },
  'bitsmixer/pictures-from-bytes': { margin: 20 },
  'bitsmixer/put-together': { margin: 20 },
  'bitsmixer/read-qr-codes': { margin: 20 },
  'bitsmixer/requests': {
    replies: {
      'https://api.example.com/items?page=2': {
        headers: JSON_REPLY,
        times: TIMES,
        body: '{"page":2,"items":[\n  {"name":"Kettle","price":24.5},\n  {"name":"Teapot","price":18}]}',
      },
    },
    steps: async app => {
      await sendOnce(app, 'Items');
      await app.leave();
    },
  },
  'bitsmixer/requests-login': {
    replies: SHOP,
    steps: async app => {
      await app.press('[data-export-text-start] [role="button"]', { within: 'PASSWORD' });
      await app.enter('blue-kettle-42');
      await sendOnce(app, 'Login');
      await sendOnce(app, 'Basket');
      await app.leave();
    },
  },
  'bitsmixer/requests-follow': {
    replies: {
      ...SHOP,
      'https://shop.example.com/delivery': {
        headers: JSON_REPLY,
        times: TIMES,
        body: '{"days":2}',
      },
    },
    steps: async app => {
      await sendOnce(app, 'Login');
      for (let after = 0; after < 2; after++) await app.press('button', { says: 'Send once' });
      await app.leave();
    },
  },
  'bitsmixer/requests-question': {
    replies: {},
    // The question is in the middle of the window, here below the nodes
    window: { width: 1800, height: 1500 },
    steps: async app => {
      await app.press('[data-export-text-start] [role="button"]', { within: 'API_TOKEN' });
      await app.enter('blue-kettle-42');
      await app.press('button', { within: 'Orders', says: 'Send' });
    },
    part: async app => around([await app.box('[role="dialog"], [role="alertdialog"]')], 24),
  },
  'bitsmixer/save-an-animation': { margin: 20 },
  'bitsmixer/secrets': {
    steps: async app => {
      await app.press('[data-export-text-start] [role="button"]', { within: 'WEBHOOK_KEY' });
      await app.enter('blue-kettle-42');
      await app.leave();
    },
  },
  'bitsmixer/settings-from-wires': {},
  'bitsmixer/templates-and-reports': {},
  'bitsmixer/trees-and-records': {
    steps: async app => {
      const row = (says, times) =>
        app.press('[data-bm-tree-row]', { within: 'Tree view', says, times });
      await row('items : [ 2 items ]', 2);
      await row('0 : { 2 members }', 2);
      await row('price : 3.5');
      await app.leave();
    },
  },
  'bitsmixer/views': {
    steps: async app => {
      const tree = says => ({ within: 'Tree view', says });
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">';
      await app.press('[data-bm-tree-row]', { ...tree(svg), times: 2 });
      await app.press(
        '[data-bm-tree-row]',
        tree('<circle cx="20" cy="20" r="16" fill="#3cb371"/>')
      );
    },
    without: ['Parse XML', 'Tree view'],
  },
  'bitsmixer/wires-and-types': {},
  'words/bits-sheet': { window: { width: 1249 }, ...numbers(64, 32) },
  'words/calculator-first-sheet': {},
  'words/calculator-flags': {},
  'words/calculator-floats': { sheet: 'Calculator A' },
  'words/calculator-gates': {},
  'words/calculator-widths': {},
  'words/floating-point': { window: NARROW, ...numbers(32) },
  'words/widths-and-formats': { window: NARROW, ...numbers(32, 8) },
};
