/**
 * Every command, export, method and function that could give a value made with a secret, or a fact
 * about one (ENGINE.md, "The cover"). A new one fails here until it is in its table: with `refused`
 * when it answers "covered" to a call that doesn't name the secrets as shown (tests/cover_tests.cpp
 * and scripts/cli/check-secrets.mjs have its case then), otherwise with why it can give none.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path: string[]) => readFileSync(join(process.cwd(), ...path), 'utf8');
const found = (text: string, pattern: RegExp) =>
  [...new Set([...text.matchAll(pattern)].map(([, name]) => name))].sort();

const REFUSED = 'refused';
const DOCUMENT = 'the bytes of files and entries, which hold no value of a secret';
const LIFE = 'the engine’s own life: no node’s value is in it';
const STATUS = 'a covered node’s state alone, its secrets, a share and its error without values';

const PASSWORD = 'the values a document keeps, for its password or while it is open with it';

const COMMANDS: Record<string, string> = {
  request: REFUSED,
  valueWrite: REFUSED,
  status: STATUS,
  load: 'answers with a number',
  edit: 'answers with a number',
  cancel: 'answers whether there was something to cancel',
  cancelNode: 'answers with how many were cancelled',
  stats: 'the store’s sums over every value, never one’s',
  stageInput: 'takes bytes, gives none',
  releaseInput: 'gives nothing',
  readInputBytes: 'refuses all but files and entries; a secret’s value is neither',
  fileStamp: DOCUMENT,
  fileQuick: DOCUMENT,
  fileWrite: 'writes the bytes that come with it',
  closeFile: LIFE,
  docOpen: DOCUMENT,
  docCreate: DOCUMENT,
  docSave: DOCUMENT,
  docCompact: DOCUMENT,
  docCompactMore: DOCUMENT,
  docExport: DOCUMENT,
  docInfo: DOCUMENT,
  docCheck: DOCUMENT,
  docClose: DOCUMENT,
  secretsOpen: PASSWORD,
  secretsSeal: 'the encrypted form of the values that come with it',
  secretsLock: 'gives nothing',
};

/** The web engine's functions */
const EXPORTS: Record<string, string> = {
  bm_request: REFUSED,
  bm_write: REFUSED,
  bm_secrets: 'secretsOpen and secretsSeal, above',
  bm_command: 'a session’s commands, above',
  bm_status: STATUS,
  bm_take: 'the answers to bm_request, bm_write and bm_secrets; a refused one has no window',
  bm_window_ptr: 'where bm_window_copy put a window',
  bm_window_copy: 'the window of an answered request',
  bm_last: 'the last reply again',
  bm_detect_formats: 'the page’s own bytes',
  bm_init: LIFE,
  bm_shutdown: LIFE,
  bm_cancel: LIFE,
  bm_pump: LIFE,
  bm_busy: LIFE,
  bm_heap: LIFE,
  bm_add_file: LIFE,
  bm_test_trap: LIFE,
  bm_test_abort: LIFE,
  bm_test_fill: LIFE,
  bm_test_release: LIFE,
  bm_test_stall: LIFE,
  bm_test_generate: 'a pattern for the tests',
};

/** The page's client */
const METHODS: Record<string, string> = {
  request: REFUSED,
  writeValue: REFUSED,
  status: STATUS,
  load: 'answers with a number',
  edit: 'answers with a number',
  editAll: 'answers with a number',
  checkpoint: 'gives nothing',
  stats: 'the store’s sums over every value, never one’s',
  stageText: 'takes bytes, gives none',
  readInputBytes: 'as the command',
  openFile: DOCUMENT,
  closeFile: DOCUMENT,
  docOpen: DOCUMENT,
  docCreate: DOCUMENT,
  docSave: DOCUMENT,
  docCompact: DOCUMENT,
  docExport: DOCUMENT,
  docCheck: DOCUMENT,
  docInfo: DOCUMENT,
  docClose: DOCUMENT,
  secretsOpen: PASSWORD,
  secretsSeal: 'the encrypted form of the values that come with it',
  secretsLock: 'gives nothing',
  fileQuick: DOCUMENT,
  fileStamp: DOCUMENT,
  fileWrite: DOCUMENT,
  route: LIFE,
  generation: LIFE,
  restarts: LIFE,
  failing: LIFE,
  graphHeld: LIFE,
  culpritOf: LIFE,
  resume: LIFE,
  tryAgain: LIFE,
  resumeGraph: LIFE,
  pendingCount: LIFE,
  on: 'the engine’s events: its start, its end and its generation',
  enforceCancels: LIFE,
  cancelReads: LIFE,
  cancelNode: LIFE,
  dispose: LIFE,
  noteRunning: LIFE,
};

const FILES = 'the files of this computer, as they are';
const WINDOWS = 'the app’s windows, whose own cover holds in what they answer';
const PROGRAM = 'the program’s own life: no value is in it';

/** What the program without a window gives its script (`bineyeHost`) */
const HOST: Record<string, string> = {
  window: REFUSED,
  writeValue: REFUSED,
  writeOutputValue: REFUSED,
  command: 'a session’s commands, above',
  environment: 'a variable that the command line names; a server for an agent has none',
  deviceSecrets: 'this computer’s, as the command line asks; a server for an agent has none',
  write: 'prints the text that comes with it',
  createOutput: 'opens a file to write in',
  writeOutput: 'writes the text that comes with it',
  writeOutputBase64: 'writes the bytes that come with it',
  writeOutputFile: 'a scratch file, which only a document’s container is written in',
  scratchFile: 'an empty file',
  finishOutput: 'the size of what was written',
  dropOutput: 'gives nothing',
  openFile: FILES,
  openShared: FILES,
  releaseFile: FILES,
  readFile: FILES,
  absolutePath: FILES,
  realPath: FILES,
  caselessAt: FILES,
  remoteDrive: FILES,
  fileKind: FILES,
  listFolder: FILES,
  fileStamp: FILES,
  libraryChains: FILES,
  openStdin: 'what is piped in',
  nextMessage: 'what is piped in',
  listen: 'what is piped in',
  resource: 'the program’s own files',
  isTerminal: PROGRAM,
  setDeadline: PROGRAM,
  guardFolders: PROGRAM,
  openInApp: WINDOWS,
  agentSettings: WINDOWS,
  linkWindows: WINDOWS,
  windows: WINDOWS,
  askWindows: WINDOWS,
  nameAgent: WINDOWS,
  showAgent: WINDOWS,
  agentStopped: WINDOWS,
  startApp: WINDOWS,
  encodeUtf8: 'the bytes of the text that comes with it',
  decodeText: 'the text of the bytes that come with it',
  sha256: 'a digest of the bytes that come with it',
  fillRandom: 'random bytes',
};

const NOW = 'the store’s state and who keeps its key';

/** The secrets kept on this device, which the app's own page asks for, and `bineye-cli` to read */
const DEVICE_SECRETS: Record<string, string> = {
  read: 'the values that the user allowed this document, for the page to put in its graph',
  list: 'names, ids and times',
  keep: 'the id of what comes with it',
  allow: NOW,
  leave: NOW,
  delete: NOW,
  unlock: NOW,
  lock: NOW,
  protect: NOW,
  startEmpty: NOW,
  giveUp: NOW,
};

/** What the page asks VS Code's extension for; what comes back is none of the page's own values */
const IN_VSCODE: Record<string, string> = {
  deviceSecrets: 'the requests of the table above, to VS Code’s own store',
  secretsRead: 'the bytes of the .env file that the user chose, for the page to put in its graph',
  secretsFile: 'the file’s name and path',
  secretsChoose: 'whether a file was chosen',
  secretsForget: 'gives nothing',
  ready: 'the document’s name, place and times',
  open: DOCUMENT,
  read: DOCUMENT,
  close: DOCUMENT,
  opened: 'gives nothing',
  edit: 'takes a step’s name, gives nothing',
  unsaved: 'gives nothing',
  pick: DOCUMENT,
  pickSave: 'the place that was chosen',
  writeFile: 'writes the bytes that come with it',
  saveNodeStatus: 'a destination’s place',
  saveNodeAdopt: 'gives nothing',
  saveNodeForget: 'gives nothing',
  saveFolderChoose: 'gives nothing',
  saveFolderEntries: 'the names in a folder',
  saveNodeChoose: 'gives nothing',
  saveNodePrune: 'takes the Secrets’ names, gives nothing',
  saveNodePins: 'the ids of monitors',
  saveNodeSetPins: 'gives nothing',
  saveNodeWrite: 'writes the bytes that come with it',
  liveSources: 'gives nothing',
  resolve: DOCUMENT,
  allow: 'gives nothing',
  linkCreated: 'gives nothing',
  stat: DOCUMENT,
  reveal: 'gives nothing',
  library: 'the chains of the library, which hold no Secret’s value',
};

const ENGINE = 'src-shared/cpp/bitsmixer';

test('every command of the engine is known', () => {
  const session = ['session/session.cpp', 'session/session_docs.cpp']
    .map(file => read(ENGINE, file))
    .join('\n');
  const program = read('src-bin/bitsmixer/EngineMain.cpp');
  const host = /allowed\{([^}]*)\}/.exec(read('src-bin/bitsmixer/EngineHost.cpp'))?.[1] ?? '';
  const commands = [
    ...found(session, /\bname == "(\w+)"/g),
    ...found(program, /\bcmd == "(\w+)"/g),
    ...found(host, /"(\w+)"/g),
  ];
  expect(commands).toEqual(expect.arrayContaining(['load', 'request', 'docExport', 'valueWrite']));
  expect(commands.filter(name => !(name in COMMANDS))).toEqual([]);
  expect(Object.keys(COMMANDS).filter(name => !commands.includes(name))).toEqual([]);
});

test('every function of the web engine is known', () => {
  const functions = found(
    read(ENGINE, 'web/worker_main.cpp'),
    /EMSCRIPTEN_KEEPALIVE\s+[\w\s*]*?(bm_\w+)\(/g
  );
  expect(functions).toEqual(Object.keys(EXPORTS).sort());
});

test('every method of the page’s client is known', () => {
  const source = read('src-shared/typescript/tools/bitsmixer/client/client.ts');
  const own = source.slice(source.indexOf('export class BmClient'));
  const methods = found(own, /^ {2}(?:async |get )?(\w+)(?:<[^>]*>)?\(/gm);
  expect(methods.filter(name => name !== 'constructor')).toEqual(Object.keys(METHODS).sort());
});

test('every function the program gives its script is known', () => {
  const functions = found(read('src-shared/cpp/headless/script_host.cpp'), /\badd\("(\w+)"/g);
  expect(functions).toEqual(Object.keys(HOST).sort());
});

test('every request to the secrets on this device is known', () => {
  const source = read('src-bin/secrets/DeviceSecrets.cpp');
  expect(found(source, /\bop == "(\w+)"/g)).toEqual(Object.keys(DEVICE_SECRETS).sort());
  // The one place where a value goes into an answer
  expect([...source.matchAll(/putText\(reply, view\(/g)]).toHaveLength(1);
  // What the command line can ask for, and that it has no other way to a value than `read`
  const stores = read('src-bin/secrets/ReadStores.cpp');
  expect(found(stores, /\bop [!=]= "(\w+)"/g)).toEqual(['list', 'read']);
  expect(stores).not.toMatch(/"values"/);
});

test('every request to VS Code’s extension is known', () => {
  const protocol = read('src-shared/typescript/tools/bitsmixer/vscode/protocol.ts');
  const requests = /function parseBmRequest([^]*?)\n}\n/.exec(protocol)?.[1] ?? '';
  expect(found(requests, /case '(\w+)'/g)).toEqual(Object.keys(IN_VSCODE).sort());
  const store = read('src-vscode/src/bitsmixer/device-secrets.ts');
  const own = found(store.slice(store.indexOf('async run(')), /case '(\w+)'/g);
  expect(own).toEqual(['allow', 'delete', 'keep', 'leave', 'list', 'read', 'unlock']);
  expect(own.filter(op => !(op in DEVICE_SECRETS))).toEqual([]);
  // The one place where a value goes into an answer
  expect([...store.matchAll(/values: Object\.fromEntries/g)]).toHaveLength(1);
  // What is logged of them: the request's name, and never the error, which could have a value in it
  const host = read('src-vscode/src/bitsmixer/secrets-host.ts');
  expect(host).not.toMatch(/catch \((\w+)\)|catch\(\(?\w+\)? =>/);
  expect(`${host}${store}`).not.toMatch(/console\./);
});

test('a server for an agent shows no secret and reads no variable', () => {
  const host = read('src-shared/cpp/headless/script_host.cpp');
  // The only two places: what the script asks is no part of either
  expect([...host.matchAll(/request\.shown/g)]).toHaveLength(1);
  expect(host).toContain('if (!guard_.active()) request.shown = cover.shown;');
  expect(host).toContain(
    `if (guard_.active() && cmd.value("cmd", "").starts_with("secrets"))
            throw std::runtime_error("a server opens no secrets");`
  );
  expect([...host.matchAll(/\bGetEnvironmentVariableW?\(|\bgetenv\(/g)]).toHaveLength(3);
  expect(host).toContain(
    'if (host.guard().active()) throw std::runtime_error("a server reads no environment variable");'
  );
});

test('a server for an agent has no way to the secrets on this device', () => {
  const host = read('src-shared/cpp/headless/script_host.cpp');
  // The one place where the script's request goes on, and it's refused before
  expect([...host.matchAll(/\bdeviceSecrets_\(/g)]).toHaveLength(1);
  expect(host).toContain(
    `if (guard_.active() || !deviceSecrets_)
        throw std::runtime_error("a server has no way to this computer's secrets");
    return deviceSecrets_(request);`
  );
  // The app's server isn't even given one
  expect(read('src-bin/agents/McpMain.cpp')).not.toMatch(/DeviceSecrets|ReadStores/);
});
