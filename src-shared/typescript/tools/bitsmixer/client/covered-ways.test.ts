/**
 * Every command, export and method that could give a value made with a secret, or a fact about one
 * (ENGINE.md, "The cover"). A new one fails here until it is in its table: with `refused` when it
 * answers "covered" to a call that doesn't name the secrets as shown (tests/cover_tests.cpp has its
 * case then), otherwise with why it can give none.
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
};

/** The web engine's functions */
const EXPORTS: Record<string, string> = {
  bm_request: REFUSED,
  bm_write: REFUSED,
  bm_command: 'a session’s commands, above',
  bm_status: STATUS,
  bm_take: 'the answers to bm_request and bm_write; a refused one has no window',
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
