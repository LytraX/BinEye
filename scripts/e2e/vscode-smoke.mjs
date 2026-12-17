// Smoke test of the installed BinEye extension in VS Code Insiders (scripts/e2e/README.md): a
// fresh temp profile, the .vsix installed there, Insiders started on a temp workspace with copies of
// the fixtures and driven over CDP (keybindings and exact command ids, real mouse clicks in the
// webviews). Run by hand only. Never uses the stable VS Code or the user's own Insiders profile.
//
//   node scripts/e2e/vscode-smoke.mjs --vsix <file.vsix>
//   node scripts/e2e/vscode-smoke.mjs --build
//
// Exit code 0 when every check passes, 1 when a check fails, 2 on a setup error.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, parse, resolve } from 'node:path';
import { readPackage } from '../utils/repo.mjs';
import { ROOT, parseOptions, sleep } from './cdp.mjs';

const DEFAULT_CODE = join(
  process.env.LOCALAPPDATA ?? '',
  'Programs',
  'Microsoft VS Code Insiders',
  'bin',
  'code-insiders.cmd'
);

const FIXTURES = 'src-shared/typescript/format/__fixtures__';
const LEGACY_FIXTURE = `${FIXTURES}/1.5.4/document.words.bineye`;
const CALCULATOR_FIXTURE = `${FIXTURES}/export/calculator-all-kinds.words.bineye`;
/**
 * A folder in the workspace folder: the save dialog lists it once it shows that folder, whatever
 * its file type filter
 */
const SAVE_MARKER = 'marker';

/** The legacy fixture's first sheet: 0x1122334455667788, a 64-bit row (bit 64 is its first cell) */
const LEGACY_INT = 0x1122334455667788n;
const bit = n => 1n << BigInt(n - 1);

/** The tab of a new document: VS Code's own untitled name */
const UNTITLED_TAB = /^Untitled-\d+$/;
/** The file name Save suggests for it: the name plus the language's extension */
const suggestedFile = label => `${label}.words.bineye`;

// Keybindings of the temp profile: exact command ids on chords nobody uses
const COMMANDS = {
  splitEditor: ['ctrl+alt+shift+f1', 'workbench.action.splitEditor'],
  reopenWith: ['ctrl+alt+shift+f2', 'workbench.action.reopenWithEditor'],
  closeAllEditors: ['ctrl+alt+shift+f3', 'workbench.action.closeAllEditors'],
  newDocument: ['ctrl+alt+shift+f4', 'bineye.words.newDocument'],
  showBinEye: ['ctrl+alt+shift+f5', 'workbench.view.extension.bineye'],
  showExplorer: ['ctrl+alt+shift+f6', 'workbench.view.explorer'],
  closeWindow: ['ctrl+alt+shift+f7', 'workbench.action.closeWindow'],
  findReplace: ['ctrl+alt+shift+f8', 'editor.action.startFindReplaceAction'],
  replaceAll: ['ctrl+alt+shift+f9', 'editor.action.replaceAll'],
  reloadWindow: ['ctrl+alt+shift+f10', 'workbench.action.reloadWindow'],
  saveAs: ['ctrl+alt+shift+f11', 'workbench.action.files.saveAs'],
  showPalette: ['ctrl+alt+shift+f12', 'workbench.action.showCommands'],
};

const SETTINGS = {
  'update.mode': 'none',
  'extensions.autoUpdate': false,
  'extensions.autoCheckUpdates': false,
  'extensions.ignoreRecommendations': true,
  'telemetry.telemetryLevel': 'off',
  'workbench.enableExperiments': false,
  'workbench.startupEditor': 'none',
  'workbench.welcomePage.walkthroughs.openOnInstall': false,
  'workbench.tips.enabled': false,
  'workbench.editor.enablePreview': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'chat.disableAIFeatures': true,
  'security.workspace.trust.enabled': false,
  // Every dialog in the workbench, so CDP can drive it (no native windows)
  'files.simpleDialog.enable': true,
  'window.dialogStyle': 'custom',
  'window.restoreWindows': 'none',
  'window.confirmBeforeClose': 'never',
  // Closing the window keeps dirty untitled documents without a prompt
  'files.hotExit': 'onExitAndWindowClose',
  'git.enabled': false,
  'npm.autoDetect': 'off',
};

function usage() {
  return `Usage: node scripts/e2e/vscode-smoke.mjs (--vsix <file> | --build) [options]
  --vsix <file>   the .vsix to install
  --build         build one first (npm run vsix in src-vscode: build:vscode, then vsce package)
  --code <path>   VS Code Insiders: bin\\code-insiders.cmd, its folder or the install folder
                  (default ${DEFAULT_CODE})
  --out <dir>     where to write failure screenshots (default: a new folder in the temp folder)
  --keep          keep the temp profile and workspace
  --timeout <s>   per-step timeout in seconds (default 45)`;
}

// ---------------------------------------------------------------------------------------------
// VS Code Insiders: install, profile, launch

/** The Insiders install of `--code`: its exe, cli.js and product.json; refuses anything else */
function findInsiders(codePath) {
  let path = resolve(codePath);
  if (existsSync(path) && statSync(path).isFile()) path = dirname(path);
  if (basename(path).toLowerCase() === 'bin') path = dirname(path);
  const exe = join(path, 'Code - Insiders.exe');
  if (!existsSync(exe)) {
    if (existsSync(join(path, 'Code.exe'))) {
      throw new Error(`${path} is the stable VS Code; this script runs only in VS Code Insiders`);
    }
    throw new Error(`VS Code Insiders not found in ${path} (use --code <path>)`);
  }
  // bin\code-insiders.cmd names the version folder the exe uses
  const cmd = readFileSync(join(path, 'bin', 'code-insiders.cmd'), 'utf8');
  const m = /"%~dp0\.\.\\([^"\\]+)\\resources\\app\\out\\cli\.js"/.exec(cmd);
  const app = m ? join(path, m[1], 'resources', 'app') : join(path, 'resources', 'app');
  const product = JSON.parse(readFileSync(join(app, 'product.json'), 'utf8'));
  if (product.quality !== 'insider') {
    throw new Error(`${exe} is "${product.quality}", not Insiders; refusing to run`);
  }
  return { exe, cli: join(app, 'out', 'cli.js'), product };
}

/** The environment for Insiders: none of the parent VS Code's variables, no ELECTRON_RUN_AS_NODE */
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(VSCODE_|ELECTRON_)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

/** True while another Insiders' background update holds `<mutex>-updating` */
function updateMutexHeld(product) {
  const name = `${product.win32MutexName}-updating`;
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `try { [Threading.Mutex]::OpenExisting('${name}').Dispose(); 'held' } catch { 'free' }`,
    ],
    { encoding: 'utf8' }
  );
  return r.stdout.trim() === 'held';
}

function runCli(insiders, args) {
  const r = spawnSync(insiders.exe, [insiders.cli, ...args], {
    env: cleanEnv({ ELECTRON_RUN_AS_NODE: '1' }),
    encoding: 'utf8',
    timeout: 120000,
  });
  if (r.status !== 0) {
    throw new Error(`code-insiders ${args[0]} failed (${r.status}): ${r.stderr || r.stdout}`);
  }
  return r.stdout;
}

function freePort() {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => ok(port));
    });
  });
}

function buildVsix(dir) {
  const out = join(dir, 'bineye.vsix');
  const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(npmCli)) throw new Error(`npm not found next to ${process.execPath}`);
  console.log('Building the extension (npm run vsix in src-vscode) …');
  const r = spawnSync(process.execPath, [npmCli, 'run', 'vsix', '--', '--out', out], {
    cwd: join(ROOT, 'src-vscode'),
    env: { ...process.env, PATH: `${dirname(process.execPath)};${process.env.PATH}` },
    stdio: 'inherit',
  });
  if (r.status !== 0 || !existsSync(out)) throw new Error('The extension build failed');
  return out;
}

// ---------------------------------------------------------------------------------------------
// CDP: one connection to the window's browser endpoint, flattened sessions for the workbench and
// every webview frame, and the console of every webview from its start

async function connectCdp(port) {
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));

  let id = 0;
  const pending = new Map();
  const sessions = new Map(); // sessionId -> targetInfo
  const contexts = new Map(); // sessionId -> execution contexts
  const consoleLog = []; // { url, level, text } of webview targets

  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      const msg = { id: ++id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      pending.set(msg.id, { ok, fail });
      ws.send(JSON.stringify(msg));
    });

  const record = (sessionId, level, text) => {
    const url = sessions.get(sessionId)?.url ?? '';
    if (url.startsWith('vscode-webview://')) consoleLog.push({ url, level, text });
  };

  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
      else ok(msg.result);
      return;
    }
    const s = msg.sessionId;
    switch (msg.method) {
      case 'Target.attachedToTarget': {
        const { sessionId, targetInfo, waitingForDebugger } = msg.params;
        sessions.set(sessionId, targetInfo);
        // A frame's domains are enabled before it runs, so a webview's first messages are
        // recorded (its URL may not be the webview's yet when it attaches)
        const setup = async () => {
          if (targetInfo.type === 'iframe') {
            contexts.set(sessionId, []);
            await send('Runtime.enable', {}, sessionId);
            await send('Log.enable', {}, sessionId);
          }
          await send(
            'Target.setAutoAttach',
            { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
            sessionId
          );
        };
        setup()
          .catch(() => {})
          .finally(() => {
            if (waitingForDebugger) {
              send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
            }
          });
        break;
      }
      case 'Target.detachedFromTarget':
        sessions.delete(msg.params.sessionId);
        contexts.delete(msg.params.sessionId);
        break;
      case 'Target.targetInfoChanged':
        for (const [sid, t] of sessions) {
          if (t.targetId === msg.params.targetInfo.targetId)
            sessions.set(sid, msg.params.targetInfo);
        }
        break;
      case 'Runtime.executionContextCreated':
        contexts.get(s)?.push(msg.params.context);
        break;
      case 'Runtime.executionContextDestroyed':
        if (contexts.has(s)) {
          contexts.set(
            s,
            contexts.get(s).filter(c => c.id !== msg.params.executionContextId)
          );
        }
        break;
      case 'Runtime.executionContextsCleared':
        if (contexts.has(s)) contexts.set(s, []);
        break;
      case 'Runtime.consoleAPICalled':
        record(
          s,
          msg.params.type,
          msg.params.args.map(a => a.value ?? a.description ?? '').join(' ')
        );
        break;
      case 'Runtime.exceptionThrown':
        record(
          s,
          'exception',
          msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text
        );
        break;
      case 'Log.entryAdded':
        record(s, msg.params.entry.level, msg.params.entry.text);
        break;
    }
  };

  await send('Target.setDiscoverTargets', { discover: true });
  return {
    send,
    sessions,
    contexts,
    consoleLog,
    close: () => ws.close(),
  };
}

// ---------------------------------------------------------------------------------------------
// The workbench

class Workbench {
  constructor(cdp, sessionId) {
    this.cdp = cdp;
    this.sessionId = sessionId;
  }

  async evaluate(expression) {
    const r = await this.cdp.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      this.sessionId
    );
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  }

  async screenshot(file) {
    const { data } = await this.cdp.send(
      'Page.captureScreenshot',
      { format: 'png' },
      this.sessionId
    );
    writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async click(x, y, count = 1) {
    const send = (type, extra = {}) =>
      this.cdp.send('Input.dispatchMouseEvent', { type, x, y, ...extra }, this.sessionId);
    await send('mouseMoved');
    for (let c = 1; c <= count; c++) {
      await send('mousePressed', { button: 'left', clickCount: c });
      await send('mouseReleased', { button: 'left', clickCount: c });
    }
  }

  /** Click the centre of the first visible workbench element whose name starts with `name`
   *  (aria-label or title; VS Code appends the keybinding, e.g. "New Words Document (Ctrl+…)") */
  async clickNamed(selector, name) {
    const r = await this.evaluate(`(() => {
      const named = e => (e.getAttribute('aria-label') || e.title || '').startsWith(${JSON.stringify(name)});
      const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(
        e => named(e) && e.getBoundingClientRect().width > 0);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    if (!r) throw new Error(`No ${selector} "${name}" in the workbench`);
    await this.click(r.x, r.y);
  }

  /** Click the centre of the first workbench element matching `selector` (and `text`, exactly) */
  async clickElement(selector, { text, count = 1 } = {}) {
    const r = await this.evaluate(`(() => {
      const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e =>
        ${text === undefined ? 'true' : `e.textContent.trim() === ${JSON.stringify(text)}`} &&
        e.getBoundingClientRect().width > 0);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    if (!r)
      throw new Error(`No ${selector}${text === undefined ? '' : ` "${text}"`} in the workbench`);
    await this.click(r.x, r.y, count);
  }

  /** A key combination such as `ctrl+z` or `ctrl+alt+shift+f3` */
  async key(combo) {
    const parts = combo.toLowerCase().split('+');
    const key = parts.pop();
    const modifiers =
      (parts.includes('alt') ? 1 : 0) |
      (parts.includes('ctrl') ? 2 : 0) |
      (parts.includes('shift') ? 8 : 0);
    const named = {
      enter: ['Enter', 13],
      escape: ['Escape', 27],
      tab: ['Tab', 9],
      home: ['Home', 36],
      end: ['End', 35],
      down: ['ArrowDown', 40],
      up: ['ArrowUp', 38],
    };
    let k;
    let vk;
    let code;
    if (named[key]) {
      [k, vk] = named[key];
      code = k;
    } else if (/^f\d+$/.test(key)) {
      k = key.toUpperCase();
      vk = 111 + Number(key.slice(1));
      code = k;
    } else {
      k = key;
      vk = key.toUpperCase().charCodeAt(0);
      code = /[0-9]/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
    }
    for (const type of ['rawKeyDown', 'keyUp']) {
      await this.cdp.send(
        'Input.dispatchKeyEvent',
        { type, modifiers, key: k, code, windowsVirtualKeyCode: vk },
        this.sessionId
      );
    }
  }

  async command(name) {
    await this.key(COMMANDS[name][0]);
  }

  async type(text) {
    await this.cdp.send('Input.insertText', { text }, this.sessionId);
  }

  /** Replace the text of a workbench input (focused and selected first, then typed) */
  async setInput(selector, text) {
    const found = await this.evaluate(`(() => {
      const e = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(e => e.getBoundingClientRect().width > 0);
      if (!e) return false;
      e.focus();
      e.select();
      return true;
    })()`);
    if (!found) throw new Error(`No ${selector} in the workbench`);
    await this.type(text);
  }

  /** Editor tabs of every group: { label, active, dirty, group } */
  tabs() {
    return this
      .evaluate(`[...document.querySelectorAll('.editor-group-container')].flatMap((g, group) =>
      [...g.querySelectorAll('.tabs-container .tab')].map(t => ({
        label: t.querySelector('.label-name')?.textContent ?? t.getAttribute('aria-label'),
        active: t.classList.contains('active') && g.classList.contains('active'),
        dirty: t.classList.contains('dirty'),
        group,
      })))`);
  }

  /** The quick input: { title, value, items } or null when hidden */
  quickInput() {
    return this.evaluate(`(() => {
      const w = document.querySelector('.quick-input-widget');
      if (!w || w.style.display === 'none' || w.getBoundingClientRect().height === 0) return null;
      return {
        title: w.querySelector('.quick-input-title')?.textContent ?? '',
        value: w.querySelector('.quick-input-box input')?.value ?? '',
        items: [...w.querySelectorAll('.monaco-list-row')].map(r =>
          r.querySelector('.label-name, .monaco-highlighted-label')?.textContent ?? r.textContent),
      };
    })()`);
  }

  /** The buttons of a workbench dialog, or null */
  dialog() {
    return this.evaluate(`(() => {
      const d = document.querySelector('.monaco-dialog-box');
      if (!d || d.getBoundingClientRect().width === 0) return null;
      return {
        message: d.querySelector('.dialog-message-text')?.textContent ?? d.textContent,
        buttons: [...d.querySelectorAll('.monaco-button')].map(b => b.textContent.trim()),
      };
    })()`);
  }

  /** Whether the active editor group shows a text editor (Monaco) */
  activeGroupHasTextEditor() {
    return this.evaluate(
      `!!document.querySelector('.editor-group-container.active .editor-container .monaco-editor')`
    );
  }

  /** The workbench element under the focus, so workbench keybindings reach it (not a webview) */
  async focusWorkbench() {
    await this.evaluate(`document.activeElement?.blur?.()`);
    await this.clickElement('.part.statusbar');
  }
}

// ---------------------------------------------------------------------------------------------
// BinEye webviews

/** An expression evaluated in the app document (the webview's #active-frame), in its main world */
async function evalInApp(cdp, sessionId, expression) {
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, sessionId);
  const frames = (frameTree.childFrames ?? []).map(c => c.frame);
  const frame = frames.find(f => f.name === 'active-frame');
  if (!frame) throw new Error('no active-frame');
  const context = (cdp.contexts.get(sessionId) ?? [])
    .filter(c => c.auxData?.frameId === frame.id && c.auxData?.isDefault)
    .pop();
  if (!context) throw new Error('no context for the active-frame');
  // CDP's evaluate isn't subject to the page's CSP (the app frame refuses eval)
  const r = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true, contextId: context.id },
    sessionId
  );
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  }
  return r.result.value;
}

/**
 * The BinEye app frames on screen, left to right: { sessionId, x, y, w, h } with x, y the app
 * document's offset in the workbench. A hidden webview still has a rect, so a frame counts only
 * when its outer iframe and every ancestor are shown.
 */
async function appFrames(cdp, wb) {
  const rects = await wb.evaluate(`[...document.querySelectorAll('iframe.webview')].map(f => {
    const r = f.getBoundingClientRect();
    let shown = r.width > 0 && r.height > 0;
    for (let e = f; e && shown; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) shown = false;
    }
    return { src: f.src, x: r.x, y: r.y, w: r.width, h: r.height, shown };
  })`);
  const frames = [];
  for (const [sessionId, t] of cdp.sessions) {
    if (t.type !== 'iframe' || !t.url.startsWith('vscode-webview://')) continue;
    const webviewId = new URL(t.url).searchParams.get('id');
    const rect = rects.find(r => r.shown && webviewId && r.src.includes(webviewId));
    if (!rect) continue;
    const inner = await cdp
      .send(
        'Runtime.evaluate',
        {
          expression: `(() => { const f = document.getElementById('active-frame'); if (!f?.contentDocument?.getElementById('root')) return null; const r = f.getBoundingClientRect(); return { x: r.x, y: r.y }; })()`,
          returnByValue: true,
        },
        sessionId
      )
      .then(r => r.result?.value)
      .catch(() => null);
    if (!inner) continue;
    frames.push({ sessionId, x: rect.x + inner.x, y: rect.y + inner.y, w: rect.w, h: rect.h });
  }
  return frames.sort((a, b) => a.x - b.x);
}

/** Evaluated in an app frame: the sheet tab names, the inputs' values and whether a sheet shows */
const APP_STATE = `(() => {
  const tabs = [...document.querySelectorAll('[role=tab]')].map(t => t.textContent.trim());
  const inputs = [...document.querySelectorAll('input')].map(i => i.value);
  return {
    tabs,
    inputs,
    bitFields: document.querySelectorAll('[aria-label^="Bit field"]').length,
    nodes: document.querySelectorAll('[data-node-canvas-node]').length,
    text: document.body.innerText.slice(0, 2000),
  };
})()`;

/** The forms a 64-bit value may show in a number input (hex, unsigned and signed decimal) */
function valueForms(value) {
  const unsigned = BigInt.asUintN(64, value);
  return [unsigned.toString(16), unsigned.toString(10), BigInt.asIntN(64, value).toString(10)];
}

const normalizeInput = v =>
  v
    .replace(/[\s_,'.]/g, '')
    .replace(/^0x/i, '')
    .toLowerCase();

function shows(state, value) {
  const forms = valueForms(value);
  return state.inputs.some(v => forms.includes(normalizeInput(v)));
}

// ---------------------------------------------------------------------------------------------
// The run

async function waitFor(what, fn, { timeout = 15000, interval = 200 } = {}) {
  const end = Date.now() + timeout;
  let last;
  let lastError;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      if (e.fatal) throw e;
      lastError = e;
    }
    await sleep(interval);
  }
  throw new Error(
    `Timed out waiting for ${what}${lastError ? ` (${lastError.message.split('\n')[0]})` : ''}`
  );
}

async function main() {
  const options = parseOptions(process.argv.slice(2), {
    vsix: '',
    build: Boolean,
    code: DEFAULT_CODE,
    out: '',
    keep: Boolean,
    timeout: '45',
    help: Boolean,
  });
  if (options.help) {
    console.log(usage());
    return 0;
  }
  if (!options.vsix && !options.build) throw new Error(`--vsix or --build is needed\n${usage()}`);
  if (options.vsix && !existsSync(options.vsix)) throw new Error(`No such file: ${options.vsix}`);

  const insiders = findInsiders(options.code);
  const stepTimeout = Number(options.timeout) * 1000;
  const t0 = Date.now();
  const tmp = mkdtempSync(join(tmpdir(), 'bineye-vscode-smoke-'));
  const userData = join(tmp, 'user-data');
  const extensionsDir = join(tmp, 'extensions');
  const workspace = join(tmp, 'workspace');
  const outDir = resolve(options.out || `${tmp}-failures`);
  console.log(`VS Code Insiders ${insiders.product.commit?.slice(0, 10)}: ${insiders.exe}`);
  console.log(`Temp folder: ${tmp}`);

  let child;
  let cdp;
  const results = [];

  const cleanup = async () => {
    cdp?.close();
    if (child && child.exitCode === null) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await new Promise(r => child.once('exit', r));
    }
    if (options.keep) {
      console.log(`Kept: ${tmp}`);
      return;
    }
    for (let i = 0; i < 40; i++) {
      try {
        rmSync(tmp, { recursive: true, force: true });
        return;
      } catch {
        await sleep(250); // helper processes still hold files
      }
    }
    console.warn(`Could not delete ${tmp}`);
  };

  try {
    // Insiders waits up to 30 s for a pending update of another Insiders, then quits
    if (updateMutexHeld(insiders.product)) {
      throw new Error(
        `Another VS Code Insiders is installing an update (${insiders.product.win32MutexName}-updating is held). ` +
          'Let it finish (close that Insiders so the update installs), then run again.'
      );
    }

    // Workspace: copies of the fixtures, one 1.5.4 copy per step so steps don't share a document
    mkdirSync(join(workspace, SAVE_MARKER), { recursive: true });
    const legacyText = readFileSync(join(ROOT, LEGACY_FIXTURE), 'utf8');
    for (const name of ['open', 'undo', 'split', 'save', 'text']) {
      writeFileSync(join(workspace, `legacy-${name}.words.bineye`), legacyText);
    }
    copyFileSync(join(ROOT, CALCULATOR_FIXTURE), join(workspace, 'calculator.words.bineye'));
    const calculator = JSON.parse(readFileSync(join(ROOT, CALCULATOR_FIXTURE), 'utf8'));
    // What the documents view must not list: a document inside node_modules and files that aren't
    // documents
    mkdirSync(join(workspace, 'node_modules'), { recursive: true });
    writeFileSync(join(workspace, 'node_modules', 'hidden.words.bineye'), legacyText);
    writeFileSync(join(workspace, 'old-index.code-search'), '{}');
    writeFileSync(join(workspace, 'README.md'), '# Smoke workspace\n');

    // Profile
    mkdirSync(join(userData, 'User'), { recursive: true });
    writeFileSync(join(userData, 'User', 'settings.json'), JSON.stringify(SETTINGS, null, 2));
    writeFileSync(
      join(userData, 'User', 'keybindings.json'),
      JSON.stringify(
        Object.values(COMMANDS).map(([key, command]) => ({ key, command })),
        null,
        2
      )
    );

    const vsix = options.vsix ? resolve(options.vsix) : buildVsix(tmp);
    const profileArgs = [`--user-data-dir=${userData}`, `--extensions-dir=${extensionsDir}`];

    // Check: installed, with the version of src-vscode/package.json
    const expectedVersion = readPackage('src-vscode').version;
    runCli(insiders, [...profileArgs, '--install-extension', vsix, '--force']);
    const listed = runCli(insiders, [...profileArgs, '--list-extensions', '--show-versions']);
    const installed = listed.split(/\r?\n/).find(l => l.toLowerCase().startsWith('lytrax.bineye@'));
    results.push(
      installed === `lytrax.bineye@${expectedVersion}`
        ? { name: 'installed', pass: true, detail: installed, ms: 0 }
        : {
            name: 'installed',
            pass: false,
            detail: `expected lytrax.bineye@${expectedVersion}, listed: ${listed.trim() || 'nothing'}`,
            ms: 0,
          }
    );

    const last = results[results.length - 1];
    console.log(`${last.pass ? 'PASS' : 'FAIL'}  installed: ${last.detail}`);

    // Launch
    const port = await freePort();
    child = spawn(
      insiders.exe,
      [
        ...profileArgs,
        `--remote-debugging-port=${port}`,
        '--new-window',
        '--disable-workspace-trust',
        '--skip-release-notes',
        '--skip-welcome',
        workspace,
      ],
      { env: cleanEnv(), stdio: 'ignore' }
    );
    const exited = new Promise(r => child.once('exit', r));
    let workbenchTarget;
    const started = Date.now();
    while (!workbenchTarget) {
      if (child.exitCode !== null) {
        const held = findInLogs(userData, /checkInnoSetupMutex: .* is held/);
        throw new Error(
          held
            ? `VS Code Insiders exited: another Insiders update holds the update mutex (${held}). Let it finish, then run again.`
            : `VS Code Insiders exited at start (code ${child.exitCode})`
        );
      }
      if (Date.now() - started > 60000) throw new Error('VS Code Insiders did not start in 60 s');
      await sleep(500);
      const list = await fetch(`http://127.0.0.1:${port}/json/list`)
        .then(r => r.json())
        .catch(() => []);
      workbenchTarget = list.find(t => t.type === 'page' && t.url.includes('workbench'));
    }

    cdp = await connectCdp(port);
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: workbenchTarget.id,
      flatten: true,
    });
    const wb = new Workbench(cdp, sessionId);
    // The test window is usually not the foreground window: without focus emulation Chromium
    // drops focus-dependent input and VS Code's keybindings stop seeing keys
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
    await waitFor(
      'the workbench',
      () => wb.evaluate(`!!document.querySelector('.monaco-workbench .part.statusbar')`),
      { timeout: 60000 }
    );
    await dismissOnboarding(wb);

    const ctx = { cdp, wb, workspace, calculator };
    const frames = () => appFrames(cdp, wb);
    const appState = f => evalInApp(cdp, f.sessionId, APP_STATE);

    /** At least `min` app frames showing a sheet, at the same place in two reads (layout done) */
    const stableFrames = (min = 1) => {
      let previous = '';
      return waitFor(
        `${min} BinEye editor(s) shown`,
        async () => {
          const fs = await frames();
          if (fs.length < min) return null;
          const states = await Promise.all(fs.map(appState));
          if (!states.every(s => s.bitFields > 0 || s.nodes > 0)) return null;
          const layout = JSON.stringify(fs.map(f => [f.x, f.y, f.w, f.h].map(Math.round)));
          const same = layout === previous;
          previous = layout;
          return same ? fs : null;
        },
        { interval: 300 }
      );
    };

    /** Close every editor; a save prompt is answered "Don't Save" */
    const closeAll = async () => {
      // A picker or dialog a failed step left open
      if (await wb.quickInput()) await wb.key('escape');
      await wb.focusWorkbench();
      await wb.command('closeAllEditors');
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const d = await wb.dialog();
        if (d) {
          const dont = d.buttons.find(b => /^Don.t Save$/.test(b));
          if (dont) await wb.clickElement('.monaco-dialog-box .monaco-button', { text: dont });
          continue;
        }
        if (!(await wb.tabs()).length) return;
      }
      throw new Error('Editors still open after Close All');
    };

    /** Open a workspace file with a double click in the explorer; resolves to its app frame */
    const openFromExplorer = async name => {
      await wb.focusWorkbench();
      await wb.command('showExplorer');
      await waitFor(`${name} in the explorer`, () =>
        wb.evaluate(
          `[...document.querySelectorAll('.explorer-folders-view .monaco-list-row .label-name')].some(e => e.textContent === ${JSON.stringify(name)})`
        )
      );
      await wb.clickElement('.explorer-folders-view .monaco-list-row .label-name', {
        text: name,
        count: 2,
      });
      await waitFor(`the tab ${name}`, async () =>
        (await wb.tabs()).some(t => t.active && t.label === name)
      );
      return (await stableFrames())[0];
    };

    /** A real click on bit `n` (1-based) of the first 64-bit row of app frame `index` */
    const clickBit = async (index, n) => {
      // Positions are read right before the click: a split moves the editors
      const f = (await stableFrames(index + 1))[index];
      const r = await evalInApp(
        cdp,
        f.sessionId,
        `(() => { const e = document.querySelector('[aria-label="Bit field (64 bits)"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`
      );
      if (!r) throw new Error('No 64-bit row in the BinEye editor');
      // Cells are equal width, bit 64 first; the click is in the lower part (the cells)
      const cell = r.w / 64;
      await wb.click(f.x + r.x + cell * (64 - n) + cell / 2, f.y + r.y + r.h * 0.7);
    };

    const activeTab = async () => (await wb.tabs()).find(t => t.active);

    /** The documents view's rows: file names of the visible rows whose path ends in `.bineye` */
    const viewRows = () =>
      wb.evaluate(`[...document.querySelectorAll('.part.sidebar .monaco-list-row')]
        .filter(r => r.getBoundingClientRect().width > 0 &&
          (r.getAttribute('aria-label') || '').toLowerCase().endsWith('.bineye'))
        .map(r => r.querySelector('.label-name')?.textContent)`);

    /** New BinEye Words Document; resolves to its tab once its BinEye editor shows the sheet */
    const newDocument = async () => {
      const before = (await wb.tabs()).map(t => t.label);
      await wb.focusWorkbench();
      await wb.command('newDocument');
      const tab = await waitFor('a new untitled tab', async () => {
        const t = await activeTab();
        return t && UNTITLED_TAB.test(t.label) && !before.includes(t.label) ? t : null;
      });
      await stableFrames();
      return tab;
    };

    /** Make the tab `label` active and wait for its BinEye editor */
    const showTab = async label => {
      await wb.clickElement('.tabs-container .tab .label-name', { text: label });
      await waitFor(`${label} active and shown`, async () => {
        const [f] = await frames();
        return (await activeTab())?.label === label && f && (await appState(f)).tabs.length;
      });
    };

    const steps = [
      [
        'explorer open: BinEye, not text',
        async () => {
          const f = await openFromExplorer('legacy-open.words.bineye');
          if (await wb.activeGroupHasTextEditor()) throw new Error('A text editor opened');
          const s = await appState(f);
          if (!s.tabs.includes('Number A') || !s.tabs.includes('Number B')) {
            throw new Error(`Sheets shown: ${JSON.stringify(s.tabs)}`);
          }
          if (!shows(s, LEGACY_INT)) throw new Error(`Values shown: ${JSON.stringify(s.inputs)}`);
          return `sheets ${s.tabs.join(', ')}`;
        },
      ],
      [
        'edit, Ctrl+Z, Ctrl+Y',
        async () => {
          const f = await openFromExplorer('legacy-undo.words.bineye');
          const edited = LEGACY_INT ^ bit(64);
          await clickBit(0, 64);
          await waitFor(
            'the edit in the view and a dirty tab',
            async () => shows(await appState(f), edited) && (await activeTab())?.dirty
          );
          await wb.key('ctrl+z');
          await waitFor(
            'Ctrl+Z: the view back and a clean tab',
            async () => shows(await appState(f), LEGACY_INT) && !(await activeTab())?.dirty
          );
          await wb.key('ctrl+y');
          await waitFor(
            'Ctrl+Y: the edit again and a dirty tab',
            async () => shows(await appState(f), edited) && (await activeTab())?.dirty
          );
          return 'dirty → clean → dirty';
        },
      ],
      [
        'split: an edit shows in the other editor',
        async () => {
          await openFromExplorer('legacy-split.words.bineye');
          await wb.focusWorkbench();
          await wb.command('splitEditor');
          const [left, right] = await stableFrames(2);
          const once = LEGACY_INT ^ bit(63);
          await clickBit(1, 63);
          await waitFor('the right editor’s edit in both', async () => {
            const ss = await Promise.all([left, right].map(appState));
            return ss.every(s => shows(s, once));
          });
          const twice = once ^ bit(62);
          await clickBit(0, 62);
          await waitFor('the left editor’s edit in both', async () => {
            const ss = await Promise.all([left, right].map(appState));
            return ss.every(s => shows(s, twice));
          });
          return 'right → left, left → right';
        },
      ],
      [
        'Ctrl+S: the file is v2 with the edit',
        async () => {
          const name = 'legacy-save.words.bineye';
          const f = await openFromExplorer(name);
          const edited = LEGACY_INT ^ bit(64);
          await clickBit(0, 64);
          await waitFor(
            'the edit in the view and a dirty tab',
            async () => shows(await appState(f), edited) && (await activeTab())?.dirty
          );
          await wb.key('ctrl+s');
          await waitFor('a clean tab', async () => !(await activeTab())?.dirty);
          const saved = JSON.parse(readFileSync(join(workspace, name), 'utf8'));
          if (saved.version !== 2) throw new Error(`version ${saved.version}`);
          const sheet = saved.sheets.find(s => s.displayName === 'Number A');
          if (BigInt(sheet?.int ?? -1) !== edited) throw new Error(`int ${sheet?.int}`);
          if (!saved.sheets.some(s => s.displayName === 'Number B')) {
            throw new Error('Number B is missing');
          }
          return `version 2, int ${sheet.int}`;
        },
      ],
      [
        'text editor edit shows in BinEye',
        async () => {
          await openFromExplorer('legacy-text.words.bineye');
          await wb.focusWorkbench();
          await wb.command('splitEditor');
          await waitFor('two BinEye editors', async () => (await frames()).length >= 2);
          await wb.focusWorkbench();
          await wb.command('reopenWith');
          const qi = await waitFor('the Reopen With picker', async () => {
            const q = await wb.quickInput();
            return q?.items.includes('Text Editor') ? q : null;
          });
          await wb.clickElement('.quick-input-widget .monaco-list-row .label-name', {
            text: 'Text Editor',
          });
          await waitFor('the text editor', () => wb.activeGroupHasTextEditor());
          await sleep(300);
          await wb.command('findReplace');
          await waitFor('the replace widget', () =>
            wb.evaluate(
              `!!document.querySelector('.editor-group-container.active .find-widget.visible.replaceToggled')`
            )
          );
          const widget = '.editor-group-container.active .find-widget';
          await wb.setInput(`${widget} textarea[aria-label="Find"]`, 'Number B');
          await wb.setInput(`${widget} .replace-part textarea`, 'Typed B');
          await sleep(200);
          await wb.command('replaceAll');
          const [left] = await waitFor('the text edit in BinEye', async () => {
            const fs = await frames();
            for (const f of fs) {
              const s = await appState(f);
              if (s.tabs.includes('Typed B') && !s.tabs.includes('Number B')) return [f];
            }
            return null;
          });
          return `picker items ${qi.items.length}; sheet tabs ${(await appState(left)).tabs.join(', ')}`;
        },
      ],
      [
        'calculator fixture shows its nodes',
        async () => {
          const f = await openFromExplorer('calculator.words.bineye');
          const sheet = calculator.sheets.find(s => s.type === 'calculator' && s.nodes?.length);
          await showSheet(ctx, f, sheet.displayName);
          const s = await waitFor(`the ${sheet.nodes.length} nodes`, async () => {
            const st = await appState(f);
            return st.nodes === sheet.nodes.length ? st : null;
          });
          ctx.calculatorFrame = f;
          return `${sheet.displayName}: ${s.nodes} nodes`;
        },
      ],
      ['export SVG through the simple dialog', async () => exportStep(ctx, 'svg')],
      ['export PNG 1× through the simple dialog', async () => exportStep(ctx, 'png')],
      [
        'New ×2: Ctrl+S asks where to save, Save As',
        async () => {
          const first = await newDocument();
          const second = await newDocument();
          const tabs = await wb.tabs();
          for (const label of [first.label, second.label]) {
            if (tabs.filter(t => t.label === label).length !== 1) {
              throw new Error(`Tabs: ${tabs.map(t => t.label).join(', ')}`);
            }
          }

          // The second one with Save As
          const saveAsFile = join(workspace, 'new-2.words.bineye');
          await wb.focusWorkbench();
          await wb.command('saveAs');
          await enterPath(wb, saveAsFile, SAVE_MARKER);
          await waitFor(`${basename(saveAsFile)} on disk`, () => existsSync(saveAsFile));

          // The first one with Ctrl+S: the dialog, in the workspace folder with the untitled name
          // and the language's extension, and nothing written before it is confirmed
          await showTab(first.label);
          const name = suggestedFile(first.label);
          const absent = [workspace, homedir(), parse(workspace).root, parse(process.cwd()).root]
            .flatMap(folder => [join(folder, name), join(folder, first.label)])
            .filter(file => !existsSync(file));
          await wb.focusWorkbench();
          await wb.key('ctrl+s');
          // The dialog shows a folder first, then fills in the name
          const proposed = join(workspace, name);
          let shown;
          await waitFor(`the save dialog with ${proposed}`, async () => {
            shown = (await wb.quickInput())?.value;
            return shown?.toLowerCase() === proposed.toLowerCase();
          }).catch(() => {
            throw new Error(`The save dialog proposes ${shown ?? 'nothing'}, not ${proposed}`);
          });
          const written = absent.filter(file => existsSync(file));
          if (written.length) throw new Error(`Written before the dialog: ${written.join(', ')}`);
          if (!(await activeTab())?.dirty) throw new Error('The tab is clean before the dialog');
          const ctrlSFile = join(workspace, 'new-1.words.bineye');
          await enterPath(wb, ctrlSFile, SAVE_MARKER);
          await waitFor(`${basename(ctrlSFile)} on disk`, () => existsSync(ctrlSFile));
          await waitFor('its tab named after the file, clean', async () => {
            const t = await activeTab();
            return t?.label === basename(ctrlSFile) && !t.dirty;
          });
          await sleep(300);

          for (const file of [ctrlSFile, saveAsFile]) {
            const text = readFileSync(file, 'utf8');
            const d = JSON.parse(text);
            const [sheet] = d.sheets;
            if (
              d.tool !== 'words' ||
              d.version !== 2 ||
              d.sheets.length !== 1 ||
              sheet.type !== 'number' ||
              sheet.displayName !== 'Number A' ||
              !sheet.numberDefinitions.some(n => n.type === 'integer' && n.bits === 64)
            ) {
              throw new Error(`Not the v2 template: ${text.slice(0, 300)}`);
            }
          }
          return `${first.label}, ${second.label}; Ctrl+S proposed ${name}; both v2 with one "Number A" sheet`;
        },
      ],
      [
        'hot exit: a reload brings a new document back in BinEye',
        async () => {
          // Two, each with its own edit: after the reload the first one is a tab that hasn't been
          // shown yet
          const docs = [];
          for (const n of [63, 64]) {
            const tab = await newDocument();
            await clickBit(0, n);
            await waitFor(`the edit in ${tab.label} and a dirty tab`, async () => {
              const [f] = await frames();
              return f && shows(await appState(f), bit(n)) && (await activeTab())?.dirty;
            });
            docs.push({ label: tab.label, edited: bit(n) });
          }
          const [hidden, restored] = docs;
          const edited = restored.edited;
          // Hot exit backs up a change after a short delay
          await sleep(1500);

          await wb.evaluate('window.smokeBeforeReload = true');
          await wb.focusWorkbench();
          await wb.command('reloadWindow');
          await waitFor(
            'the reloaded workbench',
            () =>
              wb.evaluate(
                `!window.smokeBeforeReload && !!document.querySelector('.monaco-workbench .part.statusbar')`
              ),
            { timeout: 30000 }
          );
          await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, wb.sessionId);
          await waitFor(`${restored.label} back, active and dirty`, async () => {
            const t = await activeTab();
            return t?.label === restored.label && t.dirty;
          });
          const [f] = await stableFrames();
          if (await wb.activeGroupHasTextEditor()) throw new Error('It came back as text');
          await waitFor('the edit in BinEye', async () => shows(await appState(f), edited));

          // A New after the reload is a new document, never a restored one (shown or not)
          const next = await newDocument();
          const tabs = await wb.tabs();
          for (const { label } of docs) {
            if (tabs.filter(t => t.label === label).length !== 1) {
              throw new Error(`Tabs: ${tabs.map(t => t.label).join(', ')}`);
            }
          }
          for (const { label, edited: value } of [hidden, restored]) {
            await showTab(label);
            if (await wb.activeGroupHasTextEditor()) throw new Error(`${label} came back as text`);
            await waitFor(`${label} with its edit`, async () => {
              const [g] = await frames();
              return g && shows(await appState(g), value) && (await activeTab())?.dirty;
            });
          }
          return `${hidden.label} and ${restored.label} back in BinEye with their edits; the next New is ${next.label}`;
        },
      ],
      [
        'documents view: lists the workspace documents',
        async () => {
          await wb.focusWorkbench();
          await wb.command('showBinEye');
          const expected = readdirSync(workspace)
            .filter(f => f.endsWith('.bineye'))
            .sort();
          const rows = await waitFor('the view to list the documents', async () => {
            const r = await viewRows();
            return r?.length === expected.length ? r : null;
          });
          const listed = [...rows].sort();
          if (listed.join() !== expected.join()) {
            throw new Error(`listed ${listed.join(', ')}; expected ${expected.join(', ')}`);
          }
          return `${listed.length} documents; not node_modules/hidden.words.bineye`;
        },
      ],
      [
        'documents view: a row opens the BinEye editor',
        async () => {
          await wb.focusWorkbench();
          await wb.command('showBinEye');
          await waitFor('calculator.words.bineye in the view', async () =>
            (await viewRows())?.includes('calculator.words.bineye')
          );
          await wb.clickElement('.part.sidebar .monaco-list-row .label-name', {
            text: 'calculator.words.bineye',
            count: 2,
          });
          await waitFor(
            'the calculator tab',
            async () => (await activeTab())?.label === 'calculator.words.bineye'
          );
          if (await wb.activeGroupHasTextEditor()) throw new Error('A text editor opened');
          const s = await appState((await stableFrames())[0]);
          if (!s.tabs.length) throw new Error('No sheets shown');
          return `tab ${s.tabs.join(', ')}`;
        },
      ],
      [
        'documents view: New button, watcher and Refresh',
        async () => {
          await wb.focusWorkbench();
          await wb.command('showBinEye');
          const namedVisible = (part, name) =>
            wb.evaluate(`(() => {
              const named = e => (e.getAttribute('aria-label') || e.title || '').startsWith(${JSON.stringify(name)});
              const shown = e => { for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.display === 'none' || Number(s.opacity) === 0) return false; } return e.getBoundingClientRect().width > 0; };
              return [...document.querySelectorAll(${JSON.stringify(part)} + ' .action-label')].some(e => named(e) && shown(e));
            })()`);
          await waitFor('the view’s New button', () =>
            namedVisible('.part.sidebar', 'New Words Document')
          ).catch(async e => {
            const dump =
              await wb.evaluate(`[...document.querySelectorAll('.part.sidebar .action-label')].map(e => ({
              name: e.getAttribute('aria-label') || e.title,
              w: Math.round(e.getBoundingClientRect().width),
              op: getComputedStyle(e).opacity,
              disp: getComputedStyle(e).display,
            }))`);
            throw new Error(`${e.message}: ${JSON.stringify(dump)}`);
          });
          const before = (await wb.tabs()).map(t => t.label);
          await wb.clickNamed('.part.sidebar .action-label', 'New Words Document');
          const tab = await waitFor('a new untitled tab from the button', async () => {
            const t = await activeTab();
            return t && UNTITLED_TAB.test(t.label) && !before.includes(t.label) ? t : null;
          });
          await stableFrames();

          // The file watcher adds and removes rows without a refresh
          const watched = join(workspace, 'watched.words.bineye');
          writeFileSync(watched, '{"tool":"words","version":2,"sheets":[]}');
          await waitFor('watched.words.bineye in the view', async () =>
            (await viewRows())?.includes('watched.words.bineye')
          );
          rmSync(watched);
          await waitFor(
            'the row gone after the delete',
            async () => !(await viewRows())?.includes('watched.words.bineye')
          );

          await wb.focusWorkbench();
          await wb.command('showBinEye');
          await wb.clickNamed('.part.sidebar .action-label', 'Refresh Documents');
          const after = await waitFor('the list after Refresh', async () => {
            const r = await viewRows();
            return r?.length ? r : null;
          });
          return `${tab.label} from the button; watcher add and delete; ${after.length} rows after Refresh`;
        },
      ],
      [
        'BinEye commands in the Command Palette',
        async () => {
          await wb.focusWorkbench();
          await wb.command('showPalette');
          await waitFor('the palette', async () => (await wb.quickInput())?.value !== undefined);
          await wb.type('BinEye:');
          const items = await waitFor('the BinEye commands', async () => {
            const q = await wb.quickInput();
            return q?.items.some(i => i.startsWith('BinEye:')) ? q.items : null;
          });
          const bineye = items.filter(i => i.startsWith('BinEye:'));
          if (
            !bineye.includes('BinEye: New Words Document') ||
            !bineye.includes('BinEye: Open Document…')
          ) {
            throw new Error(`palette: ${bineye.join(' | ')}`);
          }
          if (bineye.some(i => i.includes('Refresh'))) {
            throw new Error(`Refresh is in the palette: ${bineye.join(' | ')}`);
          }
          await wb.key('escape');
          return bineye.join(', ');
        },
      ],
      [
        'BinEye: Open Document… lists only documents',
        async () => {
          await wb.focusWorkbench();
          await wb.command('showPalette');
          await waitFor('the palette', async () => (await wb.quickInput())?.value !== undefined);
          await wb.type('BinEye: Open Document');
          await wb.clickElement('.quick-input-widget .monaco-list-row .label-name', {
            text: 'BinEye: Open Document…',
          });
          let shown;
          await waitFor('the open dialog listing only documents', async () => {
            shown = await wb.quickInput();
            return (
              shown &&
              /[\\/]/.test(shown.value) &&
              shown.items.includes('calculator.words.bineye') &&
              !['README.md', 'old-index.code-search', 'hidden.words.bineye'].some(n =>
                shown.items.includes(n)
              )
            );
          });
          await wb.key('escape');
          return `${shown.items.filter(i => i.endsWith('.bineye')).length} documents in ${shown.value}`;
        },
      ],
      [
        'BinEye: Open Documentation: one panel, a page from a press',
        async () => {
          const docs = async expression => {
            const [frame] = await appFrames(cdp, wb);
            return frame && evalInApp(cdp, frame.sessionId, expression);
          };
          const open = async () => {
            await wb.focusWorkbench();
            await wb.command('showPalette');
            await waitFor('the palette', async () => (await wb.quickInput())?.value !== undefined);
            await wb.type('BinEye: Open Documentation');
            await wb.clickElement('.quick-input-widget .monaco-list-row .label-name', {
              text: 'BinEye: Open Documentation',
            });
          };
          const title = () => docs(`document.querySelector('h1')?.textContent`);
          await open();
          await waitFor('the first page', async () => (await title()) === 'Documentation');
          await docs(`document.querySelector('a[href="/help/en/guides/words"]').click()`);
          await waitFor('the page of Words', async () => (await title()) === 'Words');
          await open();
          const panels = (await wb.tabs()).filter(t => t.label === 'BinEye Documentation');
          if (panels.length !== 1) throw new Error(`${panels.length} panels`);
          if ((await title()) !== 'Words') throw new Error(`the panel is at ${await title()}`);
          return 'Documentation → Words, still there when opened again';
        },
      ],
      [
        'editor title: New Words Document only for BinEye editors',
        async () => {
          const hasButton = () =>
            wb.evaluate(`(() => {
              const named = e => (e.getAttribute('aria-label') || e.title || '').startsWith('New Words Document');
              return [...document.querySelectorAll('.part.editor .action-label')].some(
                e => named(e) && e.getBoundingClientRect().width > 0);
            })()`);
          await openFromExplorer('legacy-open.words.bineye');
          await waitFor('the New button on the BinEye editor', hasButton).catch(async e => {
            const dump =
              await wb.evaluate(`[...document.querySelectorAll('.part.editor .action-label')].map(e => ({
              name: e.getAttribute('aria-label') || e.title,
              w: Math.round(e.getBoundingClientRect().width),
            }))`);
            throw new Error(`${e.message}: ${JSON.stringify(dump)}`);
          });
          // The same file as text: open README.md from the explorer (no BinEye editor to wait for)
          await wb.focusWorkbench();
          await wb.command('showExplorer');
          await waitFor('README.md in the explorer', () =>
            wb.evaluate(
              `[...document.querySelectorAll('.explorer-folders-view .monaco-list-row .label-name')].some(e => e.textContent === 'README.md')`
            )
          );
          await wb.clickElement('.explorer-folders-view .monaco-list-row .label-name', {
            text: 'README.md',
            count: 2,
          });
          await waitFor(
            'the README.md tab',
            async () => (await activeTab())?.label === 'README.md'
          );
          await waitFor('no New button for a text file', async () => !(await hasButton()));
          return 'shown for BinEye, hidden for README.md';
        },
      ],
    ];

    for (const [name, run] of steps) {
      const start = Date.now();
      try {
        await closeAll().catch(() => {});
        let timer;
        const detail = await Promise.race([
          run(),
          new Promise((_, fail) => {
            timer = setTimeout(
              () => fail(new Error(`step timeout (${stepTimeout / 1000} s)`)),
              stepTimeout
            );
          }),
        ]).finally(() => clearTimeout(timer));
        results.push({ name, pass: true, detail, ms: Date.now() - start });
        console.log(`PASS  ${name} (${Date.now() - start} ms): ${detail}`);
      } catch (e) {
        const shot = await failureShot(wb, outDir, results.length, name);
        results.push({ name, pass: false, detail: e.message, shot, ms: Date.now() - start });
        console.log(`FAIL  ${name}: ${e.message}${shot ? `\n      screenshot: ${shot}` : ''}`);
      }
    }

    // Check: no CSP violation in any webview over the whole run
    const csp = cdp.consoleLog.filter(m =>
      /Content Security Policy|Refused to (load|execute|connect|apply|evaluate|create|frame)/i.test(
        m.text
      )
    );
    if (csp.length) {
      const shot = await failureShot(wb, outDir, results.length, 'csp');
      results.push({
        name: 'no CSP violations in the webviews',
        pass: false,
        detail: csp.map(m => m.text.slice(0, 300)).join('\n      '),
        shot,
      });
    } else {
      results.push({
        name: 'no CSP violations in the webviews',
        pass: true,
        detail: `${cdp.consoleLog.length} webview console messages, none about CSP`,
      });
    }
    const cspResult = results[results.length - 1];
    console.log(`${cspResult.pass ? 'PASS' : 'FAIL'}  ${cspResult.name}: ${cspResult.detail}`);

    // Close this window only
    await closeAll().catch(() => {});
    await wb.focusWorkbench().catch(() => {});
    await wb.command('closeWindow').catch(() => {});
    const closed = await Promise.race([exited.then(() => true), sleep(20000).then(() => false)]);
    if (!closed) console.warn('The test window did not close in 20 s; ending its process');
  } finally {
    await cleanup();
  }

  // Summary
  console.log('');
  for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : `: ${r.detail}`}`);
    if (r.shot) console.log(`      screenshot: ${r.shot}`);
  }
  const failed = results.filter(r => !r.pass);
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    failed.length
      ? `\nFAIL: ${failed.length} of ${results.length} checks (${seconds} s)`
      : `\nPASS: ${results.length} checks (${seconds} s)`
  );
  return failed.length ? 1 : 0;
}

/** Text matching `re` in the profile's logs (the update mutex message), or null */
function findInLogs(userData, re) {
  const logs = join(userData, 'logs');
  if (!existsSync(logs)) return null;
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        const found = walk(p);
        if (found) return found;
      } else if (e.name.endsWith('.log')) {
        const m = re.exec(readFileSync(p, 'utf8'));
        if (m) return m[0];
      }
    }
    return null;
  };
  return walk(logs);
}

/** A fresh profile's first-run dialogs: closed with their own buttons, when they show */
async function dismissOnboarding(wb) {
  const buttons = ['Continue without Signing In', 'Skip', 'Get Started', 'Not Now'];
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    const found = await wb.evaluate(`(() => {
      const names = ${JSON.stringify(buttons)};
      const b = [...document.querySelectorAll('.monaco-workbench button, .monaco-workbench .monaco-button, .monaco-workbench a.monaco-button')]
        .find(b => names.includes(b.textContent.trim()) && b.getBoundingClientRect().width > 0);
      return b ? b.textContent.trim() : null;
    })()`);
    if (found) {
      await wb.clickElement('.monaco-workbench button, .monaco-workbench .monaco-button', {
        text: found,
      });
      await sleep(700);
      continue;
    }
    await sleep(300);
  }
}

/** Show a sheet of an app frame by clicking its tab */
async function showSheet({ cdp, wb }, f, name) {
  const r = await evalInApp(
    cdp,
    f.sessionId,
    `(() => { const e = [...document.querySelectorAll('[role=tab]')].find(t => t.textContent.trim() === ${JSON.stringify(name)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`
  );
  if (!r) throw new Error(`No sheet tab "${name}"`);
  await wb.click(f.x + r.x, f.y + r.y);
}

/** Click the element of an app frame whose text is exactly `text` (the innermost one) */
async function clickAppText({ cdp, wb }, f, text) {
  const r = await evalInApp(
    cdp,
    f.sessionId,
    `(() => { const e = [...document.querySelectorAll('body *')].filter(e => e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0).pop(); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`
  );
  if (!r) throw new Error(`No "${text}" in the BinEye editor`);
  await wb.click(f.x + r.x, f.y + r.y);
}

/**
 * The simple save dialog: its value is a full path (the folder it proposes may be anywhere, e.g.
 * the home folder). The folder of `file` is typed first and the dialog must list it (it lists
 * `marker`, a file known to be there) before the name is typed and Enter accepts: the dialog
 * updates its folder asynchronously, and an Enter before that saves into the folder it started in.
 */
async function enterPath(wb, file, marker) {
  const input = '.quick-input-widget .quick-input-box input';
  await waitFor('the save dialog', async () => {
    const q = await wb.quickInput();
    return q && /[\\/]/.test(q.value) ? q : null;
  });
  // The dialog selects the name part itself shortly after it opens: type after that, and again
  // if the value isn't the folder
  await sleep(500);
  const folder = dirname(file) + '\\';
  for (let i = 0; i < 3 && (await wb.quickInput())?.value !== folder; i++) {
    await wb.setInput(input, folder);
    await sleep(300);
  }
  await waitFor(`the dialog in ${folder}`, async () => {
    const q = await wb.quickInput();
    return q?.value === folder && q.items.includes(marker);
  });
  await wb.evaluate(
    `document.querySelector(${JSON.stringify(input)}).setSelectionRange(9999, 9999)`
  );
  await wb.type(basename(file));
  await waitFor('the typed path', async () => (await wb.quickInput())?.value === file);
  await sleep(300);
  if ((await wb.quickInput())?.value !== file) throw new Error('The save dialog changed the path');
  await wb.key('enter');
}

const BLOB_HOOK = `(() => {
  if (window.__smokeCaptures) { window.__smokeCaptures.length = 0; return 'reset'; }
  window.__smokeCaptures = [];
  const original = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    const buffer = await original.call(this);
    const hash = await crypto.subtle.digest('SHA-256', buffer.slice(0));
    window.__smokeCaptures.push({
      type: this.type,
      size: buffer.byteLength,
      sha256: [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join(''),
    });
    return buffer;
  };
  return 'hooked';
})()`;

/**
 * Export the calculator sheet as SVG or PNG 1× through the simple dialog. The Blob the app writes
 * goes through `Blob.prototype.arrayBuffer` (the VS Code write path), where the hook records its
 * size and SHA-256; the file on disk must equal it.
 */
async function exportStep(ctx, format) {
  const { cdp, wb, workspace, calculator } = ctx;
  const sheet = calculator.sheets.find(s => s.type === 'calculator' && s.nodes?.length);
  const f = await (async () => {
    const [frame] = await appFrames(cdp, wb);
    if (frame && (await evalInApp(cdp, frame.sessionId, APP_STATE)).nodes) return frame;
    throw new Error('closed');
  })().catch(async () => {
    // Steps are independent: open the calculator again when the previous step didn't leave it
    await wb.focusWorkbench();
    await wb.command('showExplorer');
    await wb.clickElement('.explorer-folders-view .monaco-list-row .label-name', {
      text: 'calculator.words.bineye',
      count: 2,
    });
    await waitFor('the calculator editor', async () => {
      const [fr] = await appFrames(cdp, wb);
      return fr && (await evalInApp(cdp, fr.sessionId, APP_STATE)).tabs.length;
    });
    // The editor may still move after it shows (a click can miss the sheet tab): click again
    // until the nodes show, at the frame's current place
    return waitFor(
      'the nodes',
      async () => {
        const [fr] = await appFrames(cdp, wb);
        if (!fr) return null;
        if ((await evalInApp(cdp, fr.sessionId, APP_STATE)).nodes) return fr;
        await showSheet(ctx, fr, sheet.displayName);
        return null;
      },
      { interval: 500 }
    );
  });

  await evalInApp(cdp, f.sessionId, BLOB_HOOK);
  const file = join(workspace, `smoke.${format}`);
  rmSync(file, { force: true });
  await clickAppText(ctx, f, 'Export');
  if (format === 'png') {
    await waitFor('the PNG scale options', () =>
      evalInApp(
        cdp,
        f.sessionId,
        `[...document.querySelectorAll('body *')].some(e => e.textContent.trim() === '1×')`
      )
    );
    await clickAppText(ctx, f, '1×');
    await sleep(200);
  }
  const item = format === 'svg' ? 'Export as SVG…' : 'Export as PNG…';
  await waitFor(`the menu item ${item}`, () =>
    evalInApp(
      cdp,
      f.sessionId,
      `[...document.querySelectorAll('[role=menuitem]')].some(e => e.textContent.trim() === ${JSON.stringify(item)})`
    )
  );
  const logStart = cdp.consoleLog.length;
  await clickAppText(ctx, f, item);
  await enterPath(wb, file, SAVE_MARKER);
  const capture = await waitFor(
    'the written Blob',
    async () => {
      // The toolbar logs a failed export before its snack
      const failed = cdp.consoleLog.slice(logStart).find(m => /export failed/i.test(m.text));
      if (failed) throw Object.assign(new Error(failed.text.slice(0, 300)), { fatal: true });
      const c = await evalInApp(cdp, f.sessionId, 'window.__smokeCaptures');
      return c?.length ? c[c.length - 1] : null;
    },
    { timeout: 30000 }
  );
  const bytes = await waitFor(`${basename(file)} with ${capture.size} bytes`, () => {
    if (!existsSync(file)) return null;
    const b = readFileSync(file);
    return b.length === capture.size ? b : null;
  });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== capture.sha256) {
    throw new Error(`${basename(file)}: SHA-256 ${sha256} ≠ the Blob's ${capture.sha256}`);
  }
  if (format === 'svg') {
    const m = /^<svg [^>]*?width="([\d.]+)" height="([\d.]+)"/.exec(bytes.toString('utf8', 0, 400));
    if (!m) throw new Error('Not an SVG');
    ctx.sceneSize = [Number(m[1]), Number(m[2])];
    return `${capture.size} bytes, ${m[1]} × ${m[2]}, SHA-256 equal to the Blob's`;
  }
  if (bytes.toString('latin1', 1, 4) !== 'PNG') throw new Error('Not a PNG');
  // IHDR: at 1× the PNG is the scene's size (the SVG's width and height, when that step ran)
  const size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (ctx.sceneSize && size.some((v, i) => v !== Math.round(ctx.sceneSize[i]))) {
    throw new Error(`PNG ${size.join(' × ')}, not 1× of the scene ${ctx.sceneSize.join(' × ')}`);
  }
  return `${capture.size} bytes, ${size.join(' × ')}${ctx.sceneSize ? ' (1× of the scene)' : ''}, SHA-256 equal to the Blob's`;
}

async function failureShot(wb, outDir, index, name) {
  try {
    mkdirSync(outDir, { recursive: true });
    const file = join(
      outDir,
      `${String(index).padStart(2, '0')}-${name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '')}.png`
    );
    await wb.screenshot(file);
    return file;
  } catch {
    return null;
  }
}

main().then(
  code => process.exit(code),
  e => {
    console.error(`ERROR: ${e.message}`);
    process.exit(2);
  }
);
