#!/usr/bin/env node
// Runs BitsMixer's web self-test (docs/en/architecture/bitsmixer/WEB.md, "The self-test") in a
// browser of its own, and writes its results.
//
//   node scripts/bitsmixer/web-selftest.mjs --page <dir> --out <out.json> --work <dir>
//        [--browser chrome|firefox|safari|vscode|none] [--input file|opfs] [--port <n>] [--run <name>]
//        [--keep-input] [--profile <file.cpuprofile>]
//
// - --page: the folder build-web-selftest.mjs made.
// - The server (127.0.0.1) serves the page and takes its results: POST /log (printed with a
//   timestamp), /partial (all but the frame gaps), /done. In Chrome it also answers /control:
//   "file" sets the page's file input to the 2 GiB input on disk (generated in --work the first
//   time), "quota" lowers the origin's quota and resets it (CDP).
// - Browsers, each with a profile of its own in --work, removed afterwards (its OPFS with it):
//   chrome is Chrome Beta through CDP (never the stable Chrome); firefox gets --input opfs; safari
//   is a safaridriver session on macOS (its own website data; --input opfs; needs Safari's "Allow
//   remote automation"); none only serves. vscode is VS Code Insiders
//   (never the stable VS Code) with a user-data and an extensions folder of its own, the
//   extension under development (src-vscode), and BINEYE_BM_SELFTEST set: the extension opens the
//   page in a webview, streams the 2 GiB input from disk into OPFS, writes the results, and quits.
// - --profile (a diagnostic, Chrome): the first engine worker's CPU profile during the full run.
// - The deadline (HOST.md's rules): 15 minutes in all, and 2 minutes after the page saved its
//   partial results. A run that passes it is written as it stands, marked "forced", with exit 2.
//   Exit 0 when every check passed, 1 when one failed.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { log, parseArgs } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.page || !a.out || !a.work) {
  console.error(
    'usage: web-selftest.mjs --page <dir> --out <out.json> --work <dir> [--browser chrome|firefox|none]'
  );
  process.exit(2);
}
const page = path.resolve(a.page);
const outFile = path.resolve(a.out);
const work = path.resolve(a.work);
const browser = a.browser ?? 'chrome';
const input =
  a.input ?? (browser === 'chrome' ? 'file' : browser === 'vscode' ? 'extension' : 'opfs');
const runName = a.run ?? new Date().toISOString().replace(/[:.]/g, '-');
const DEADLINE_MS = 15 * 60_000;
const AFTER_PARTIAL_MS = 120_000;
const INPUT_SIZE = 2 ** 31;
fs.mkdirSync(work, { recursive: true });

// ---- the input on disk (Chrome's file input), as SelfTest.cpp writes it ----------------------------

function generateInput(file) {
  if (fs.existsSync(file) && fs.statSync(file).size === INPUT_SIZE) return 0;
  const t0 = Date.now();
  const B64 = Buffer.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/');
  const block = 4 << 20;
  const buf = Buffer.alloc(block);
  const fd = fs.openSync(file + '.part', 'w');
  try {
    for (let at = 0; at < INPUT_SIZE; at += block) {
      for (let k = 0, g = (at / 4) * 3; k < block; k += 4, g += 3) {
        const p0 = ((Math.imul(g, 2654435761) >>> 24) ^ (g >>> 13)) & 0xff;
        const p1 = ((Math.imul(g + 1, 2654435761) >>> 24) ^ ((g + 1) >>> 13)) & 0xff;
        const p2 = ((Math.imul(g + 2, 2654435761) >>> 24) ^ ((g + 2) >>> 13)) & 0xff;
        const v = (p0 << 16) | (p1 << 8) | p2;
        buf[k] = B64[(v >>> 18) & 63];
        buf[k + 1] = B64[(v >>> 12) & 63];
        buf[k + 2] = B64[(v >>> 6) & 63];
        buf[k + 3] = B64[v & 63];
      }
      fs.writeSync(fd, buf, 0, block, at);
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(file + '.part', file);
  return Date.now() - t0;
}

// ---- CDP (Chrome Beta) ------------------------------------------------------------------------------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.waiters = new Map();
    this.events = [];
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.method) for (const fn of this.events) fn(m);
      if (m.id && this.waiters.has(m.id)) {
        const w = this.waiters.get(m.id);
        this.waiters.delete(m.id);
        if (m.error) w.reject(new Error(`${w.method}: ${m.error.message}`));
        else w.resolve(m.result);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        log(`page console error: ${m.params.args?.map(x => x.value ?? x.description).join(' ')}`);
      } else if (m.method === 'Runtime.exceptionThrown') {
        log(
          `page exception: ${m.params?.exceptionDetails?.exception?.description ?? JSON.stringify(m.params?.exceptionDetails)}`
        );
      }
    };
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    return new Cdp(ws);
  }
  send(method, params = {}, sessionId) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method}: no answer in 30 s`)), 30_000);
      this.waiters.set(id, {
        method,
        resolve: v => (clearTimeout(timer), resolve(v)),
        reject: e => (clearTimeout(timer), reject(e)),
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

const CHROME_BETA = 'C:\\Program Files\\Google\\Chrome Beta\\Application\\chrome.exe';

async function startChrome(url) {
  const profile = path.join(work, `chrome-profile-${runName}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const proc = spawn(
    CHROME_BETA,
    [
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const portFile = path.join(profile, 'DevToolsActivePort');
  const t0 = Date.now();
  while (!fs.existsSync(portFile) || fs.readFileSync(portFile, 'utf8').split('\n').length < 2) {
    if (Date.now() - t0 > 30_000) throw new Error('Chrome Beta gave no DevTools port in 30 s');
    await new Promise(r => setTimeout(r, 100));
  }
  const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${wsPath}`);
  const { targetInfos } = await cdp.send('Target.getTargets');
  const target = targetInfos.find(t => t.type === 'page');
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  });
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  // --profile: the first engine worker's CPU profile during the full run (a diagnostic)
  let workerSession = null;
  if (a.profile) {
    cdp.events.push(m => {
      if (
        m.method === 'Target.attachedToTarget' &&
        m.params.targetInfo.type === 'worker' &&
        !workerSession
      ) {
        workerSession = m.params.sessionId;
        void cdp
          .send('Profiler.enable', {}, workerSession)
          .then(() => cdp.send('Profiler.setSamplingInterval', { interval: 200 }, workerSession));
        void cdp.send('Runtime.runIfWaitingForDebugger', {}, workerSession);
      }
    });
    await cdp.send(
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
      sessionId
    );
  }
  const { product } = await cdp.send('Browser.getVersion');
  await cdp.send('Page.navigate', { url }, sessionId);
  return {
    name: product,
    async profile(what) {
      if (!workerSession) return;
      if (what === 'start') await cdp.send('Profiler.start', {}, workerSession);
      else {
        const { profile } = await cdp.send('Profiler.stop', {}, workerSession);
        fs.writeFileSync(path.resolve(a.profile), JSON.stringify(profile));
        log(`profile written: ${a.profile}`);
      }
    },
    async control(op, body, origin) {
      if (op === 'file') {
        const file = path.join(work, 'input-2g.b64');
        const ms = generateInput(file);
        if (ms) log(`generated the 2 GiB input in ${ms} ms`);
        const { root } = await cdp.send('DOM.getDocument', {}, sessionId);
        const { nodeId } = await cdp.send(
          'DOM.querySelector',
          { nodeId: root.nodeId, selector: '#input' },
          sessionId
        );
        await cdp.send('DOM.setFileInputFiles', { nodeId, files: [file] }, sessionId);
        return { ok: true, file, generateMs: ms };
      }
      if (op === 'quota') {
        if (body.reset) {
          await cdp.send('Storage.overrideQuotaForOrigin', { origin }, sessionId);
          return { ok: true, reset: true };
        }
        // The page says its usage (navigator.storage.estimate): CDP's Storage.getUsageAndQuota
        // gives "Internal error" for this origin in Chrome Beta 159
        const usage = Number(body.usage ?? 0);
        const quotaSize = Math.round(usage + Number(body.extra ?? 256 << 20));
        await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize }, sessionId);
        return { ok: true, usage, quotaSize };
      }
      return { ok: false };
    },
    async close() {
      try {
        await cdp.send('Browser.close');
      } catch {
        // gone already
      }
      const t1 = Date.now();
      while (proc.exitCode === null && Date.now() - t1 < 15_000)
        await new Promise(r => setTimeout(r, 100));
      if (proc.exitCode === null) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
      await new Promise(r => setTimeout(r, 500));
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      return !fs.existsSync(profile);
    },
  };
}

const FIREFOX = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';

/**
 * Safari through safaridriver (macOS): a WebDriver session, which keeps its own website data apart
 * from the user's (a profile of its own), in a window of its own. Needs Safari's "Allow remote
 * automation". The session's end closes its window; the user's Safari and its windows stay.
 */
async function startSafari(url) {
  const port = 47200 + Math.floor(Math.random() * 500);
  const driver = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const wd = async (method, p, body) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`WebDriver ${method} ${p}: ${JSON.stringify(j.value ?? j)}`);
    return j.value;
  };
  let session = null;
  const t0 = Date.now();
  while (!session) {
    try {
      session = await wd('POST', '/session', {
        capabilities: { alwaysMatch: { browserName: 'safari' } },
      });
    } catch (error) {
      if (Date.now() - t0 > 30_000) {
        driver.kill();
        throw error;
      }
      await new Promise(r => setTimeout(r, 500));
    }
  }
  const id = session.sessionId;
  const version = session.capabilities?.browserVersion ?? '?';
  // A window of a size that fits the frames' probe, on top
  await wd('POST', `/session/${id}/window/rect`, { width: 1200, height: 800 }).catch(() => null);
  await wd('POST', `/session/${id}/url`, { url });
  return {
    name: `Safari ${version} (safaridriver)`,
    async control() {
      return null;
    },
    async close() {
      await wd('DELETE', `/session/${id}`).catch(e => log(String(e)));
      driver.kill();
      await new Promise(r => setTimeout(r, 1000));
      return driver.exitCode !== null || driver.signalCode !== null;
    },
  };
}

async function startFirefox(url) {
  const profile = path.join(work, `firefox-profile-${runName}`);
  fs.rmSync(profile, { recursive: true, force: true });
  fs.mkdirSync(profile, { recursive: true });
  // Frames and timers keep running when the window is covered (task 103), no first-run pages
  fs.writeFileSync(
    path.join(profile, 'user.js'),
    [
      'user_pref("widget.windows.window_occlusion_tracking.enabled", false);',
      'user_pref("toolkit.startup.max_resumed_crashes", -1);',
      'user_pref("browser.shell.checkDefaultBrowser", false);',
      'user_pref("browser.aboutwelcome.enabled", false);',
      'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
      'user_pref("browser.startup.homepage_override.mstone", "ignore");',
      'user_pref("app.update.disabledForTesting", true);',
      'user_pref("dom.min_background_timeout_value", 4);',
      '',
    ].join('\n')
  );
  const proc = spawn(FIREFOX, ['-profile', profile, '-no-remote', '-new-instance', url], {
    stdio: 'ignore',
  });
  const ver = spawnSync(FIREFOX, ['--version'], { encoding: 'utf8' }).stdout?.trim() ?? 'Firefox';
  return {
    name: ver,
    async control() {
      return null;
    },
    async close() {
      // Only this run's Firefox: the processes whose command line names its profile (the
      // launcher may have handed over to another process), and their children. Never another
      // Firefox of the user's.
      const pids = new Set([proc.pid, ...processesOf('firefox.exe', profile)]);
      for (const pid of pids) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
      await new Promise(r => setTimeout(r, 1500));
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      return !fs.existsSync(profile);
    },
  };
}

const CODE_INSIDERS =
  process.env.LOCALAPPDATA &&
  path.join(
    process.env.LOCALAPPDATA,
    'Programs',
    'Microsoft VS Code Insiders',
    'Code - Insiders.exe'
  );

/** The processes of this executable whose command line names `marker` (this run's own) */
function processesOf(image, marker) {
  const ps = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name = '${image}'" | Where-Object { $_.CommandLine -like '*${marker.replace(/'/g, "''")}*' } | ForEach-Object { $_.ProcessId }`,
    ],
    { encoding: 'utf8' }
  );
  return ps.stdout.split(/\s+/).filter(Boolean).map(Number);
}

/** VS Code Insiders on its own profile; the extension writes <outBase>.partial/.done.json, .log */
async function startVsCode(outBase) {
  // --input file: the probe of a File in the webview; the page's file input is set through VS
  // Code's remote debugging port (CDP), in the webview's frame
  const fileInput = input === 'file';
  const debugPort = fileInput ? 9300 + Math.floor(Math.random() * 500) : 0;
  const ud = path.join(work, `vscode-user-${runName}`);
  const ed = path.join(work, `vscode-ext-${runName}`);
  for (const d of [ud, ed]) fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(path.join(ud, 'User'), { recursive: true });
  fs.mkdirSync(ed, { recursive: true });
  // No update while the run goes (task 103: Insiders updated itself on its first start), no
  // welcome page, no telemetry
  fs.writeFileSync(
    path.join(ud, 'User', 'settings.json'),
    JSON.stringify({
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'workbench.startupEditor': 'none',
      'security.workspace.trust.enabled': false,
      'extensions.autoUpdate': false,
      'extensions.autoCheckUpdates': false,
      // A document opened from the command line goes to a text editor before the extension
      // under development registers its own: this makes VS Code wait for it (and activate it)
      'workbench.editorAssociations': { '*.words.bineye': 'bineye.words.editor' },
    })
  );
  const file = path.join(work, 'input-2g.b64');
  const ms = generateInput(file);
  if (ms) log(`generated the 2 GiB input in ${ms} ms`);
  for (const f of ['.partial.json', '.done.json', '.log']) fs.rmSync(outBase + f, { force: true });
  const env = { ...process.env };
  // This shell may run inside another VS Code: nothing of its own may reach Insiders
  for (const k of Object.keys(env)) if (/^(ELECTRON_RUN_AS_NODE|VSCODE_)/.test(k)) delete env[k];
  Object.assign(env, {
    BINEYE_BM_SELFTEST: page,
    BINEYE_BM_SELFTEST_OUT: outBase,
    BINEYE_BM_SELFTEST_FILE: fileInput ? '' : file,
    BINEYE_BM_SELFTEST_INPUT: fileInput ? 'file' : 'extension',
    BINEYE_BM_SELFTEST_QUIT: '1',
    BINEYE_BM_SELFTEST_RUN: runName,
  });
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  // A Words document activates the extension (its activation events are its editor, its view
  // and its commands): a copy of the 1.5.4 fixture, in this run's folder
  const doc = path.join(ud, 'activate.words.bineye');
  fs.copyFileSync(
    path.join(
      repo,
      'src-shared',
      'typescript',
      'format',
      '__fixtures__',
      '1.5.4',
      'document.words.bineye'
    ),
    doc
  );
  const proc = spawn(
    CODE_INSIDERS,
    [
      `--user-data-dir=${ud}`,
      `--extensions-dir=${ed}`,
      `--extensionDevelopmentPath=${path.join(repo, 'src-vscode')}`,
      '--new-window',
      '--skip-release-notes',
      '--skip-welcome',
      '--disable-workspace-trust',
      ...(fileInput ? [`--remote-debugging-port=${debugPort}`] : []),
      doc,
    ],
    { stdio: 'ignore', env }
  );
  let version = 'VS Code Insiders';
  for (const d of fs.readdirSync(path.dirname(CODE_INSIDERS))) {
    const p = path.join(path.dirname(CODE_INSIDERS), d, 'resources', 'app', 'package.json');
    if (fs.existsSync(p))
      version = `VS Code Insiders ${JSON.parse(fs.readFileSync(p, 'utf8')).version}`;
  }
  let logAt = 0;
  let fileSet = false;
  return {
    name: version,
    vscode: { outBase },
    /** Sets the webview's file input once the page waits for it (the file-input probe) */
    async setFile() {
      if (!fileInput || fileSet) return;
      const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`)
        .then(r => r.json())
        .catch(() => []);
      for (const t of list) {
        if (!/^vscode-webview:/.test(t.url ?? '') || !t.webSocketDebuggerUrl) continue;
        const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
        try {
          // The page is the webview's inner frame: the whole tree, through the frames
          const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
          const find = n => {
            if (n.nodeName === 'INPUT' && (n.attributes ?? []).join(' ').includes('input'))
              return n;
            for (const c of [
              ...(n.children ?? []),
              ...(n.contentDocument ? [n.contentDocument] : []),
            ]) {
              const f = find(c);
              if (f) return f;
            }
            return null;
          };
          const node = find(root);
          if (!node) continue;
          await cdp.send('DOM.setFileInputFiles', {
            backendNodeId: node.backendNodeId,
            files: [file],
          });
          fileSet = true;
          log(`the webview's file input is set (CDP, ${t.url.slice(0, 60)}...)`);
          return;
        } finally {
          cdp.ws.close();
        }
      }
    },
    /** The extension's log lines, printed as they come */
    poll() {
      if (!fs.existsSync(outBase + '.log')) return;
      const text = fs.readFileSync(outBase + '.log', 'utf8');
      for (const line of text.slice(logAt).split('\n').filter(Boolean)) {
        logLines.push(line);
        log(`page: ${line.slice(13)}`);
      }
      logAt = text.length;
    },
    async control() {
      return null;
    },
    async close() {
      const t1 = Date.now();
      while (proc.exitCode === null && Date.now() - t1 < 20_000)
        await new Promise(r => setTimeout(r, 200));
      // Only this run's VS Code: the processes whose command line names its user-data folder
      const pids = processesOf('Code - Insiders.exe', ud);
      if (pids.length) log(`VS Code left ${pids.length} processes: ending them`);
      for (const pid of pids) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
      await new Promise(r => setTimeout(r, 1000));
      for (const d of [ud, ed])
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      // Its lines are in out.json's log
      for (const f of ['.partial.json', '.done.json', '.log'])
        fs.rmSync(outBase + f, { force: true });
      return !fs.existsSync(ud) && !fs.existsSync(ed);
    },
  };
}

// ---- the server -----------------------------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};

let partial = null;
let partialAt = 0;
let done = null;
let session = null;
const logLines = [];

function body(req) {
  return new Promise(resolve => {
    const parts = [];
    req.on('data', d => parts.push(d));
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST') {
    const text = await body(req);
    let j = {};
    try {
      j = JSON.parse(text);
    } catch {
      // a line that isn't JSON is still logged
    }
    if (url.pathname === '/log') {
      const line = j.line ?? text;
      logLines.push(`${new Date().toISOString().slice(11, 23)} ${line}`);
      log(`page: ${line}`);
      if (a.profile && session?.profile) {
        if (line === 'step: full run') await session.profile('start').catch(e => log(String(e)));
        if (line === 'step: kept windows') await session.profile('stop').catch(e => log(String(e)));
      }
    } else if (url.pathname === '/partial') {
      partial = j;
      partialAt = Date.now();
      log('page: partial results saved');
    } else if (url.pathname === '/done') {
      done = j;
      log('page: done');
    } else if (url.pathname === '/control') {
      const r = session
        ? await session
            .control(j.op, j, `http://127.0.0.1:${server.address().port}`)
            .catch(e => ({ ok: false, error: String(e) }))
        : null;
      if (!r) {
        res.writeHead(404).end();
        return;
      }
      log(`control ${j.op}: ${JSON.stringify(r)}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r));
      return;
    }
    res.writeHead(204).end();
    return;
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = path.join(page, name);
  if (
    !file.startsWith(page + path.sep) ||
    !fs.existsSync(file) ||
    fs.statSync(file).isDirectory()
  ) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
});

await new Promise(resolve => server.listen(Number(a.port ?? 0), '127.0.0.1', resolve));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/index.html?input=${input}&run=${encodeURIComponent(runName)}`;
log(`serving ${page} at ${url}`);

const t0 = Date.now();
let browserName = browser;
try {
  if (browser === 'chrome') session = await startChrome(url);
  else if (browser === 'firefox') session = await startFirefox(url);
  else if (browser === 'vscode') session = await startVsCode(path.join(work, `vscode-${runName}`));
  else if (browser === 'safari') session = await startSafari(url);
  else log('no browser started: open the URL above');
  if (session) browserName = session.name;
  log(`browser: ${browserName}`);

  let why = null;
  while (!done) {
    await new Promise(r => setTimeout(r, 250));
    if (session?.vscode) {
      // The extension's files stand for the server's posts
      session.poll();
      if (logLines.some(l => l.includes('waiting for the file input'))) await session.setFile();
      const ob = session.vscode.outBase;
      if (!partial && fs.existsSync(ob + '.partial.json')) {
        partial = JSON.parse(fs.readFileSync(ob + '.partial.json', 'utf8'));
        partialAt = Date.now();
        log('page: partial results saved');
      }
      if (fs.existsSync(ob + '.done.json')) {
        done = JSON.parse(fs.readFileSync(ob + '.done.json', 'utf8'));
        log('page: done');
      }
    }
    if (Date.now() - t0 > DEADLINE_MS) {
      why = 'the 15-minute deadline';
      break;
    }
    if (partialAt && Date.now() - partialAt > AFTER_PARTIAL_MS) {
      why = 'no end 2 minutes after the partial results';
      break;
    }
  }
  session?.vscode && session.poll(); // the extension's last lines
  const results = done ?? partial ?? { passed: false, checks: [], error: 'no results' };
  const out = {
    run: runName,
    browser: browserName,
    input,
    completed: !!done,
    forced: why,
    passed: !!done && results.passed === true,
    ms: Date.now() - t0,
    results,
    log: logLines,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  const failed = (results.checks ?? []).filter(c => !c.ok).map(c => c.name);
  log(
    `${out.passed ? 'PASSED' : 'FAILED'}: ${(results.checks ?? []).filter(c => c.ok).length}/${(results.checks ?? []).length} checks` +
      `${why ? ` (ended by ${why})` : ''}${failed.length ? `; failed: ${failed.join('; ')}` : ''}`
  );
  process.exitCode = why || !done ? 2 : out.passed ? 0 : 1;
} catch (error) {
  log(`the run failed: ${error.stack ?? error}`);
  process.exitCode = 2;
} finally {
  if (session) log(`browser closed, profile removed: ${await session.close()}`);
  if (!a['keep-input']) fs.rmSync(path.join(work, 'input-2g.b64'), { force: true });
  server.close();
  server.closeAllConnections?.();
}
