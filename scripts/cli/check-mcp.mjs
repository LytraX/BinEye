// The MCP server's rules, run against the command-line program: what an agent may read and write
// in every spelling of a path, what a kept document finds again at each call, the names Windows
// can't have, and a client that goes away during a call. Each case says what it expects and what
// the program did; the exit code is 1 when any differs.
//
// Usage: node scripts/cli/check-mcp.mjs --program <bineye-cli> --work <folder> [--documents <json>]
// The cases' documents come from the documentation's examples, which need the repository's
// node_modules. Elsewhere, give them as `--documents`: `--save-documents <json>` writes that file.
// `--work` gets the folders and files of the cases, and the program's own data folder (APPDATA,
// XDG_DATA_HOME, HOME point into it). On Windows it must be on a drive that takes junctions, and
// the cases through a share, `subst` and `net use` reach it as `\\localhost\X$\…`.

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, parse, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { containerBytes } from './container.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    documents: { type: 'string' },
    'save-documents': { type: 'string' },
  },
});

/** The two examples the cases use: an edit distance of two files, and a SHA-256 */
async function examples() {
  if (options.documents) return JSON.parse(readFileSync(options.documents, 'utf8'));
  const { importRepo } = await import('../bitsmixer/lib/ts-hooks.mjs');
  const { loadSite } = await importRepo('scripts/docs/site.ts');
  const { documents } = await loadSite();
  return {
    distance: documents['analyse/distance#kitten-sitting'],
    sha2: documents['hash/sha2#abc'],
  };
}
if (options['save-documents']) {
  writeFileSync(options['save-documents'], JSON.stringify(await examples()));
  process.exit(0);
}
if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);
const windows = process.platform === 'win32';

/** No call takes longer: one that does is stuck */
const CALL_MS = 120_000;

const { distance, sha2 } = await examples();

// ---- the folders ------------------------------------------------------------------------------

rmSync(work, { recursive: true, force: true });
const at = (...parts) => join(work, ...parts);
const allowed = at('allowed');
const written = at('written');
const outside = at('outside');
const other = at('other');
// The data folder inside the folder agents may write in: its files are refused all the same
// macOS has it in HOME, Library, Application Support: HOME goes inside the folder there
const home = process.platform === 'darwin' ? join(written, 'home') : at('home');
const appData =
  process.platform === 'darwin'
    ? join(home, 'Library', 'Application Support')
    : join(written, 'appdata');
const data = join(appData, 'BinEye');
/** The data folder as a path inside the folder agents may write in, in another spelling of it */
const dataIn = folder => join(folder, relative(written, data));
for (const folder of [allowed, written, outside, other, data, home])
  mkdirSync(folder, { recursive: true });
const env = {
  ...process.env,
  APPDATA: appData,
  LOCALAPPDATA: home,
  XDG_DATA_HOME: appData,
  HOME: home,
};

/** The folders Settings, Agents lists, as the app keeps them */
function settings(folders) {
  writeFileSync(
    join(data, 'storage.json'),
    JSON.stringify({ 'bineye.agents.folders': JSON.stringify(folders) })
  );
}
settings([]);

/** A document whose input A is the file at `target`, linked */
function linkedTo(target) {
  const document = structuredClone(distance);
  document.sources = document.sources.map(source =>
    source.id === 'src-a'
      ? {
          id: 'src-a',
          kind: 'file',
          kindVersion: 1,
          mode: 'linked',
          name: parse(target).base,
          path: { absolute: target, platform: windows ? 'windows' : 'posix' },
          fingerprint: { size: 6 },
        }
      : source
  );
  return containerBytes(document);
}

const doc = join(allowed, 'doc.bitsmixer.bineye');
writeFileSync(doc, containerBytes(distance));
writeFileSync(join(outside, 'secret.txt'), 'secret');
writeFileSync(
  join(allowed, 'linked-there.bitsmixer.bineye'),
  linkedTo(join(outside, 'secret.txt'))
);
writeFileSync(
  join(allowed, 'linked-missing.bitsmixer.bineye'),
  linkedTo(join(outside, 'none.txt'))
);
writeFileSync(join(other, 'other.txt'), 'kitten');
writeFileSync(join(allowed, 'linked-other.bitsmixer.bineye'), linkedTo(join(other, 'other.txt')));
writeFileSync(join(allowed, 'linked-later.bitsmixer.bineye'), linkedTo(join(allowed, 'later.txt')));
writeFileSync(join(data, 'kept.bitsmixer.bineye'), containerBytes(distance));
writeFileSync(join(allowed, 'sha2.bitsmixer.bineye'), containerBytes(sha2));

// ---- a client ---------------------------------------------------------------------------------

function startServer(args) {
  const child = spawn(program, ['mcp', ...args], { stdio: ['pipe', 'pipe', 'pipe'], env });
  const waiting = new Map();
  child.stderr.resume();
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  const exited = new Promise(done => child.on('exit', code => done(code)));
  let next = 1;
  const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method, params) =>
    new Promise((done, failed) => {
      const id = next++;
      const timer = setTimeout(() => failed(new Error(`no answer to ${method}`)), CALL_MS);
      waiting.set(id, message => {
        clearTimeout(timer);
        done(message);
      });
      send({ jsonrpc: '2.0', id, method, params });
    });
  const call = (name, args) =>
    request('tools/call', { name, arguments: args }).then(answer => answer.result ?? answer.error);
  return {
    child,
    exited,
    call,
    start: async () => {
      await request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'check-mcp', version: '1' },
      });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    },
    stop: () => {
      child.stdin.end();
      return exited;
    },
  };
}

/** What a call came to: a refusal's key, an output's error's key, or the outputs' values */
function outcome(result) {
  const content = result.structuredContent ?? {};
  if (result.isError) return content.error?.key ?? 'error';
  const failed = (content.outputs ?? []).find(output => output.error);
  if (failed) return failed.error.key;
  const unread = (content.notRun ?? [])[0];
  if (unread) return `notRun ${unread.key ?? unread.kind}`;
  return (content.outputs ?? []).map(o => o.text ?? o.hex ?? o.number).join(',') || 'ok';
}

let failures = 0;
function expect(name, got, wanted) {
  const ok = Array.isArray(wanted) ? wanted.includes(got) : got === wanted;
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${got}${ok ? '' : ` (expected ${wanted})`}`);
}

const run = (server, document, more = {}) =>
  server.call('run_document', { document, ...more }).then(outcome);
const into = (server, file) => run(server, doc, { into: [{ output: 'Three edits apart', file }] });

// ---- one server, the folders on its command line and in the settings --------------------------

const server = startServer(['--allow-read', allowed, '--allow-write', written]);
await server.start();

console.log('# what lies outside isn’t told, whether it is there or not');
expect(
  'a linked file outside that is there',
  await run(server, join(allowed, 'linked-there.bitsmixer.bineye')),
  'cli.file.outside'
);
expect(
  'a linked file outside that isn’t',
  await run(server, join(allowed, 'linked-missing.bitsmixer.bineye')),
  'cli.file.outside'
);

console.log('# a kept document finds its links again at each call');
const linkedOther = join(allowed, 'linked-other.bitsmixer.bineye');
expect('a linked file in a folder not allowed', await run(server, linkedOther), 'cli.file.outside');
settings([{ path: other, access: 'read' }]);
expect('the folder added in Settings, the same document', await run(server, linkedOther), '3');
settings([]);
expect('the folder removed again', await run(server, linkedOther), 'cli.file.outside');
const linkedLater = join(allowed, 'linked-later.bitsmixer.bineye');
expect('a linked file not made yet', await run(server, linkedLater), [
  'notRun tools.bitsmixer.sources.missing',
  'tools.bitsmixer.sources.missing',
]);
writeFileSync(join(allowed, 'later.txt'), 'kitten');
expect('the file made', await run(server, linkedLater), '3');

console.log('# paths are given whole');
expect('a relative document', await run(server, 'doc.bitsmixer.bineye'), 'mcp.path.relative');
expect(
  'a relative input file',
  await run(server, doc, { inputs: [{ name: 'A', file: 'a.txt' }] }),
  'mcp.path.relative'
);
expect('a relative file to write', await into(server, 'out.txt'), 'mcp.path.relative');

console.log('# the data folder, inside a folder agents may write in');
expect(
  'a document in it',
  await run(server, join(data, 'kept.bitsmixer.bineye')),
  'cli.file.dataFolder'
);
expect('a new file in it', await into(server, join(data, 'new.txt')), 'cli.write.dataFolder');

if (windows) {
  console.log('# names Windows keeps for devices, or that end in a dot or a space');
  for (const name of ['CON', 'nul.txt', 'COM1', 'c.bin.', 'c.bin. '])
    expect(
      `into ${JSON.stringify(name)}`,
      await into(server, join(written, name)),
      'cli.write.badName'
    );
  expect(
    'nothing of them made',
    ['c.bin', 'nul.txt'].filter(n => existsSync(join(written, n))).join(',') || 'none',
    'none'
  );
}

// Case counts as the volume says: Windows and the Mac's default volume ignore it, Linux doesn't
writeFileSync(join(written, 'probe-case.txt'), '');
const caseless = existsSync(join(written, 'PROBE-CASE.TXT'));
console.log(
  `# names that differ only in case, on a volume that ${caseless ? 'ignores' : 'keeps'} it`
);
expect(
  'the allowed folder spelled in capitals',
  await run(server, at('ALLOWED', 'doc.bitsmixer.bineye')),
  caseless ? '3' : 'cli.file.outside'
);
writeFileSync(join(written, 'case.txt'), 'kitten');
const sameInCase = await run(server, doc, {
  inputs: [{ name: 'A', file: join(written, 'case.txt') }],
  into: [{ output: 'Three edits apart', file: join(written, 'CASE.txt') }],
});
expect(
  'a file written that the call reads, in other case',
  sameInCase === 'mcp.write.read' ? 'refused' : 'written',
  caseless ? 'refused' : 'written'
);

// A write whose folder is swapped for a link out while the run goes on: SHA-256 of 512 MiB gives
// the time to swap it, a quarter of the way through
console.log('# a write folder swapped for a link out during the run');
const swap = join(written, 'swap');
mkdirSync(swap);
const big = join(allowed, 'big.bin');
writeFileSync(big, Buffer.alloc(512 * 1024 * 1024, 7));
const hashBig = (on, more = {}) =>
  on.call('run_document', {
    document: join(allowed, 'sha2.bitsmixer.bineye'),
    inputs: [{ name: 'Bytes', file: big }],
    seconds: 600,
    ...more,
  });
/** How long a call that hashes it takes: each call reads the file again */
async function hashTime(on) {
  const started = Date.now();
  await hashBig(on);
  return Date.now() - started;
}
const quarter = (await hashTime(server)) / 4;
const pending = hashBig(server, {
  into: [{ output: 'Digest', file: join(swap, 'digest.bin') }],
});
await new Promise(done => setTimeout(done, quarter));
renameSync(swap, join(written, 'swapped'));
symlinkSync(outside, swap, 'junction');
const swapped = outcome(await pending);
expect(
  'nothing written outside',
  existsSync(join(outside, 'digest.bin')) ? 'written outside' : 'not outside',
  'not outside'
);
console.log(`     (the call: ${swapped})`);
rmSync(swap, { force: true, recursive: false });
await server.stop();

// ---- other spellings of the data folder -------------------------------------------------------

if (windows) {
  console.log('# the data folder through a share, subst and net use');
  const { root } = parse(written);
  const share = `\\\\localhost\\${root[0]}$\\${written.slice(root.length)}`;
  /** A drive letter nothing uses */
  const free = () => 'QRSTUVWXYZ'.split('').find(letter => !existsSync(`${letter}:\\`));
  const spellings = [['a share', share, () => {}]];
  const substLetter = free();
  try {
    execFileSync('subst', [`${substLetter}:`, written]);
    spellings.push([
      'subst',
      `${substLetter}:\\`,
      () => execFileSync('subst', [`${substLetter}:`, '/d']),
    ]);
  } catch (error) {
    console.log(`     subst couldn't be made: ${error.message}`);
  }
  const netLetter = free();
  try {
    execFileSync('net', ['use', `${netLetter}:`, share], { stdio: 'ignore' });
    spellings.push([
      'net use',
      `${netLetter}:\\`,
      () => execFileSync('net', ['use', `${netLetter}:`, '/delete', '/y'], { stdio: 'ignore' }),
    ]);
  } catch (error) {
    console.log(`     net use couldn't map ${share}: ${error.message}`);
  }
  for (const [what, folder, remove] of spellings) {
    const through = startServer(['--allow-read', allowed, '--allow-write', folder]);
    await through.start();
    const inData = dataIn(folder);
    expect(
      `${what}: a document in the data folder`,
      await run(through, join(inData, 'kept.bitsmixer.bineye')),
      'cli.file.dataFolder'
    );
    expect(
      `${what}: a new file in it`,
      await into(through, join(inData, 'new.txt')),
      'cli.write.dataFolder'
    );
    expect(`${what}: nothing made`, existsSync(join(data, 'new.txt')) ? 'made' : 'none', 'none');
    await through.stop();
    remove();
  }
} else {
  console.log('# the data folder through a link to it');
  const alias = at('alias');
  symlinkSync(written, alias);
  const through = startServer(['--allow-read', allowed, '--allow-write', alias]);
  await through.start();
  const inData = dataIn(alias);
  expect(
    'a document in the data folder',
    await run(through, join(inData, 'kept.bitsmixer.bineye')),
    'cli.file.dataFolder'
  );
  expect('a new file in it', await into(through, join(inData, 'new.txt')), 'cli.write.dataFolder');
  await through.stop();
}

// ---- a client that goes away -------------------------------------------------------------------

console.log('# stdin closed during a call');
const leaving = startServer(['--allow-read', allowed]);
await leaving.start();
// How long the call takes with the client there: stdin closes a quarter of the way through, and
// the program must end well before the call would
const whole = await hashTime(leaving);
void hashBig(leaving);
await new Promise(done => setTimeout(done, whole / 4));
const closed = Date.now();
leaving.child.stdin.end();
const timer = new Promise(done => setTimeout(() => done('still running'), 10_000));
const ended = await Promise.race([leaving.exited.then(() => 'ended'), timer]);
const after = Date.now() - closed;
expect(
  'the program ends at once',
  ended === 'ended' && after < whole / 2 ? 'at once' : `${ended}, ${after} ms`,
  'at once'
);
console.log(`     (${after} ms after stdin closed; the whole call takes ${whole} ms)`);
if (ended !== 'ended') leaving.child.kill();
rmSync(big, { force: true });

console.log(failures ? `${failures} not as expected` : 'all as expected');
process.exit(failures ? 1 : 0);
