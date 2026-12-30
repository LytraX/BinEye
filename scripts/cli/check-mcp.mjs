// The MCP server's rules, run against the command-line program: what an agent may read and write
// in every spelling of a path, what a kept document finds again at each call, the names Windows
// can't have, and a client that goes away during a call. Each case says what it expects and what
// the program did; the exit code is 1 when any differs.
//
// Usage: node scripts/cli/check-mcp.mjs --program <bineye-cli> --work <folder> [--also <folder>]…
//        [--documents <json>] [--app <BinEye>]
// With `--app`, the server is the app's own, `BinEye --mcp`: it takes no folders from its command
// line, so each server's are put in the settings it reads while it runs. `--program` still does what
// is the command line's own.
// The cases' documents are the documentation's examples; documents.mjs says when `--documents` is
// needed.
// `--work` gets the folders and files of the cases, and the program's own data folder (APPDATA,
// XDG_DATA_HOME, HOME point into it). On Windows it must be on a drive that takes junctions, and
// the cases through a share, `subst` and `net use` reach it as `\\localhost\X$\…`. Each `--also`
// folder, on another volume (exFAT, FAT32), gets the cases that write files too.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  chmodSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, parse, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { containerBytes } from './container.mjs';
import { exampleDocuments } from './documents.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    also: { type: 'string', multiple: true },
    documents: { type: 'string' },
    app: { type: 'string' },
  },
});

if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);
const windows = process.platform === 'win32';

/** The file system of a folder's volume */
function volumeKind(folder) {
  if (!windows) return process.platform;
  const command = `(Get-Volume -DriveLetter ${resolve(folder)[0]}).FileSystem`;
  return execFileSync('powershell', ['-NoProfile', '-Command', command]).toString().trim();
}

/** No call takes longer: one that does is stuck */
const CALL_MS = 120_000;

/** The examples the cases use: an edit distance of two files, and a SHA-256 */
const { 'analyse/distance#kitten-sitting': distance, 'hash/sha2#abc': sha2 } =
  await exampleDocuments(options.documents);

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

/** The folders the app's own servers were started with, by server: their command line has none */
const started = new Map();
let listed = [];

/** The folders Settings, Agents lists, as the app keeps them, with its switch on */
function settings(folders) {
  listed = folders;
  writeFileSync(
    join(data, 'storage.json'),
    JSON.stringify({
      'bineye.agents.on': 'true',
      'bineye.agents.folders': JSON.stringify([...folders, ...[...started.values()].flat()]),
    })
  );
}
settings([]);

/** The folders of `--allow-read` and `--allow-write`, as the settings have them */
function foldersIn(args) {
  const folders = [];
  for (let i = 0; i < args.length; i += 2)
    folders.push({ path: args[i + 1], access: args[i] === '--allow-write' ? 'readWrite' : 'read' });
  return folders;
}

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
  const own = Symbol('server');
  if (options.app) {
    started.set(own, foldersIn(args));
    settings(listed);
  }
  const [served, command] = options.app
    ? [resolve(options.app), ['--mcp']]
    : [program, ['mcp', ...args]];
  const child = spawn(served, command, { stdio: ['pipe', 'pipe', 'pipe'], env });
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
      if (started.delete(own)) settings(listed);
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

/** What `run --format raw` gives for the edit distance: what a file written with it must hold */
const OUTPUT = 'Three edits apart';
const rawBytes = execFileSync(program, ['run', doc, '--out', OUTPUT, '--format', 'raw'], { env });
const RAW = 'the bytes of --format raw';
/** Whether a file holds those bytes */
function readBack(file) {
  if (!existsSync(file)) return 'no file';
  const bytes = readFileSync(file);
  return bytes.equals(rawBytes) ? RAW : `other bytes: ${JSON.stringify(bytes.toString('latin1'))}`;
}

const run = (server, document, more = {}) =>
  server.call('run_document', { document, ...more }).then(outcome);
const into = (server, file) => run(server, doc, { into: [{ output: OUTPUT, file }] });

/** The sentence `run --out` said, by the words that tell it apart */
function sentenceOf(said) {
  if (said === 'ok') return 'ok';
  if (said.includes('in use by another program')) return 'locked';
  if (said.includes('is read-only')) return 'read-only';
  if (said.includes('permission')) return 'denied';
  return said;
}

/** A program other than the one under test holding `file` open, sharing delete or not */
async function holding(file, shareDelete) {
  const share = shareDelete ? 'ReadWrite, Delete' : 'ReadWrite';
  const script = `$f = [IO.File]::Open('${file}', 'Open', 'Read', [IO.FileShare]'${share}'); 'open'; [Console]::In.ReadLine() | Out-Null; $f.Close()`;
  const holder = spawn('powershell', ['-NoProfile', '-Command', script], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  await new Promise((done, failed) => {
    const timer = setTimeout(() => failed(new Error('the file was never held')), 30_000);
    holder.stdout.once('data', () => {
      clearTimeout(timer);
      done();
    });
  });
  return () => {
    holder.stdin.end('\n');
    return new Promise(done => holder.on('exit', done));
  };
}

/** A SHA-256 document whose saved bytes are `text` */
const sha2Of = text => {
  const document = structuredClone(sha2);
  document.sources[0].value = text;
  return containerBytes(document);
};
const sha256 = text => createHash('sha256').update(text).digest('hex');
/** Whether a call's outcome is the SHA-256 of `text`, whatever the case of its digits */
const digestOf = (got, text) =>
  got.toLowerCase().includes(sha256(text)) ? `SHA-256 of ${text}` : got;

/** `run --out` into a file: `ok`, or the program's exit code and what it said */
function runOut(file, ...more) {
  try {
    execFileSync(program, ['run', doc, '--out', `${OUTPUT}=${file}`, '--allow-writes', ...more], {
      env,
      stdio: 'pipe',
    });
    return 'ok';
  } catch (error) {
    return `exit ${error.status}: ${String(error.stderr).trim()}`;
  }
}

// ---- writing works, into a new file and over one made before ----------------------------------

/** On the volume of `folder`, which agents may write in */
async function writesIn(folder, volume) {
  console.log(`# files written and read back, ${volume}`);
  mkdirSync(folder, { recursive: true });
  const fresh = join(folder, 'run-out.txt');
  rmSync(fresh, { force: true });
  const said = runOut(fresh);
  expect(`run --out, a new file${said === 'ok' ? '' : ` (${said})`}`, readBack(fresh), RAW);
  writeFileSync(fresh, 'old');
  const again = runOut(fresh, '--overwrite');
  expect(
    `run --out --overwrite, over a file${again === 'ok' ? '' : ` (${again})`}`,
    readBack(fresh),
    RAW
  );
  const writer = startServer(['--allow-read', allowed, '--allow-write', folder]);
  await writer.start();
  const made = join(folder, 'mcp-out.txt');
  rmSync(made, { force: true });
  const first = await into(writer, made);
  expect(`run_document into, a new file (${first})`, readBack(made), RAW);
  writeFileSync(made, 'old');
  const second = await into(writer, made);
  expect(`run_document into, over the file it made (${second})`, readBack(made), RAW);

  // A name of one character: shorter than any other a rename is given
  const short = join(folder, 'a');
  rmSync(short, { force: true });
  const shortNew = runOut(short);
  expect(
    `run --out, a file named a${shortNew === 'ok' ? '' : ` (${shortNew})`}`,
    readBack(short),
    RAW
  );
  writeFileSync(short, 'old');
  const shortOver = runOut(short, '--overwrite');
  expect(
    `run --out --overwrite, over a file named a${shortOver === 'ok' ? '' : ` (${shortOver})`}`,
    readBack(short),
    RAW
  );
  rmSync(short);
  const intoShort = await into(writer, short);
  expect(`run_document into, a file named a (${intoShort})`, readBack(short), RAW);
  writeFileSync(short, 'old');
  const intoShortOver = await into(writer, short);
  expect(
    `run_document into, over the file named a it made (${intoShortOver})`,
    readBack(short),
    RAW
  );

  // A kept document is the same by its contents, not by its stamp: an edit can keep its size and
  // time (exFAT counts time in 2 s)
  const stale = join(folder, 'stale.bitsmixer.bineye');
  writeFileSync(stale, sha2Of('abc'));
  const { atime, mtime } = statSync(stale);
  expect('a kept document, first', digestOf(await run(writer, stale), 'abc'), 'SHA-256 of abc');
  writeFileSync(stale, sha2Of('abd'));
  utimesSync(stale, atime, mtime);
  expect(
    'the same size, its time set back',
    digestOf(await run(writer, stale), 'abd'),
    'SHA-256 of abd'
  );
  writeFileSync(`${stale}.new`, sha2Of('abe'));
  utimesSync(`${stale}.new`, atime, mtime);
  renameSync(`${stale}.new`, stale);
  expect(
    'another file of the same size and time put in its place',
    digestOf(await run(writer, stale), 'abe'),
    'SHA-256 of abe'
  );

  if (windows) {
    // NTFS replaces a file another program has open, if it lets it be deleted; exFAT can't
    const ntfs = volume.includes('NTFS');
    // run_document replaces only a file it made: each is made by it first
    const target = join(folder, 'held-out.txt');
    for (const shareDelete of [true, false]) {
      rmSync(target, { force: true });
      await into(writer, target);
      const release = await holding(target, shareDelete);
      const said = sentenceOf(runOut(target, '--overwrite'));
      const mcp = await into(writer, target);
      await release();
      const replaced = shareDelete && ntfs;
      const what = shareDelete
        ? 'open in another program, sharing delete'
        : 'open in another program';
      expect(`run --out --overwrite, ${what}`, said, replaced ? 'ok' : 'locked');
      expect(`run_document into, ${what}`, mcp, replaced ? 'ok' : 'cli.write.locked');
    }
  }
  // A file its owner marked read-only stays, on every system: elsewhere than Windows a rename
  // would replace it, the folder's permission deciding
  {
    const readOnly = join(folder, 'read-only.txt');
    if (existsSync(readOnly)) chmodSync(readOnly, 0o666);
    rmSync(readOnly, { force: true });
    await into(writer, readOnly);
    writeFileSync(readOnly, 'old');
    chmodSync(readOnly, 0o444);
    expect(
      'run --out --overwrite, a read-only file',
      sentenceOf(runOut(readOnly, '--overwrite')),
      'read-only'
    );
    expect(
      'run_document into, a read-only file',
      await into(writer, readOnly),
      'cli.write.readOnlyFile'
    );
    expect('  the file', readBack(readOnly), 'other bytes: "old"');
    chmodSync(readOnly, 0o666);
  }
  await writer.stop();
}

// ---- one server, the folders on its command line and in the settings --------------------------

await writesIn(written, `the --work volume (${volumeKind(written)})`);
for (const folder of options.also ?? [])
  await writesIn(join(resolve(folder), 'written'), `--also ${folder} (${volumeKind(folder)})`);

const server = startServer(['--allow-read', allowed, '--allow-write', written]);
await server.start();

console.log('# a refusal is the same, byte for byte, whether what lies outside is there or not');
// The name given in capitals and on disk in small letters: where case doesn't count, a reply
// that names the disk's spelling tells that the file is there
const file = (...parts) => [() => writeFileSync(join(...parts), 'x'), () => rmSync(join(...parts))];
const folder = (...parts) => [
  () => mkdirSync(join(...parts)),
  () => rmSync(join(...parts), { recursive: true }),
];
const pairs = [
  [
    'a document under a file outside',
    'read',
    join(outside, 'PAIR.TXT', 'doc.bitsmixer.bineye'),
    ...file(outside, 'pair.txt'),
  ],
  [
    'a document under a folder outside',
    'read',
    join(outside, 'PAIRS', 'doc.bitsmixer.bineye'),
    ...folder(outside, 'pairs'),
  ],
  [
    'a file to write under a file outside',
    'write',
    join(outside, 'PAIR.TXT', 'out.txt'),
    ...file(outside, 'pair.txt'),
  ],
  [
    'a file to write under a folder outside',
    'write',
    join(outside, 'PAIRS', 'out.txt'),
    ...folder(outside, 'pairs'),
  ],
  [
    'a document through a link whose target is outside',
    'read',
    join(allowed, 'lead', 'doc.bitsmixer.bineye'),
    ...folder(outside, 'target'),
  ],
  [
    'a file to write through a link whose target is outside',
    'write',
    join(written, 'lead', 'out.txt'),
    ...folder(outside, 'target'),
  ],
];
symlinkSync(join(outside, 'target'), join(allowed, 'lead'), 'junction');
symlinkSync(join(outside, 'target'), join(written, 'lead'), 'junction');
/** A call's whole reply, but for how long it took */
const replyTo = async (how, path) =>
  JSON.stringify(
    await server.call(
      'run_document',
      how === 'read'
        ? { document: path }
        : { document: doc, into: [{ output: OUTPUT, file: path }] }
    )
  ).replace(/(\\?"ms\\?":)\d+/g, '$10');
for (const [what, how, path, make, unmake] of pairs) {
  const without = await replyTo(how, path);
  make();
  const withIt = await replyTo(how, path);
  unmake();
  const key = outcome(JSON.parse(without));
  expect(
    `${what} (${key})`,
    without === withIt ? 'the same' : `differs:\n       ${without}\n       ${withIt}`,
    'the same'
  );
}

console.log('# a refusal in a folder allowed already says so, and nothing of where it leads');
/** Every text in a reply, where its sentences are */
const textOf = reply => {
  const texts = [];
  const walk = value => {
    if (typeof value === 'string') texts.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(JSON.parse(reply));
  return texts.join('\n');
};
for (const [what, how, path, key] of [
  [
    'a document through a link',
    'read',
    join(allowed, 'lead', 'doc.bitsmixer.bineye'),
    'cli.file.outsideAllowed',
  ],
  [
    'a file to write through a link',
    'write',
    join(written, 'lead', 'out.txt'),
    'cli.write.outsideAllowed',
  ],
]) {
  const reply = await replyTo(how, path);
  expect(what, outcome(JSON.parse(reply)), key);
  const text = textOf(reply);
  expect(
    '  it names the allowed folder, not the target',
    text.includes(join(outside, 'target'))
      ? text
      : text.includes(how === 'read' ? allowed : written)
        ? 'the allowed folder'
        : text,
    'the allowed folder'
  );
}
rmSync(join(allowed, 'lead'), { force: true });
rmSync(join(written, 'lead'), { force: true });
const movable = at('movable');
mkdirSync(movable);
writeFileSync(join(movable, 'doc.bitsmixer.bineye'), containerBytes(distance));
const movedAway = startServer(['--allow-read', movable]);
await movedAway.start();
expect(
  'a document in an allowed folder',
  await run(movedAway, join(movable, 'doc.bitsmixer.bineye')),
  '3'
);
renameSync(movable, at('movable-away'));
expect(
  'the folder moved away',
  await run(movedAway, join(movable, 'doc.bitsmixer.bineye')),
  'cli.file.outsideGone'
);
await movedAway.stop();

console.log('# a hard link in an allowed folder to a file in the data folder');
writeFileSync(join(data, 'input.txt'), 'kitten');
linkSync(join(data, 'kept.bitsmixer.bineye'), join(allowed, 'hard.bitsmixer.bineye'));
linkSync(join(data, 'input.txt'), join(allowed, 'hard-input.txt'));
expect(
  'as the document',
  await run(server, join(allowed, 'hard.bitsmixer.bineye')),
  'cli.file.dataFolder'
);
expect(
  'as an input',
  await run(server, doc, { inputs: [{ name: 'A', file: join(allowed, 'hard-input.txt') }] }),
  'cli.file.dataFolder'
);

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
  console.log('# a colon in the name of a file to write, which names a stream');
  expect('into w.txt:evil', await into(server, join(written, 'w.txt:evil')), 'cli.write.badName');
  expect(
    'into BinEye:evil.txt beside the data folder',
    await into(server, `${data}:evil.txt`),
    'cli.write.badName'
  );
  expect('run --out into w.txt:evil', runOut(join(written, 'w.txt:evil')).split(':')[0], 'exit 4');
  for (const where of [written, appData])
    expect(
      `nothing made in ${relative(work, where)}`,
      readdirSync(where)
        .filter(name => name.startsWith('.'))
        .join(',') || 'none',
      'none'
    );

  console.log('# no file held between two calls');
  const held = join(allowed, 'held');
  mkdirSync(held);
  writeFileSync(join(held, 'in.txt'), 'kitten');
  writeFileSync(join(held, 'doc.bitsmixer.bineye'), linkedTo(join(held, 'in.txt')));
  expect(
    'a document with its linked file there',
    await run(server, join(held, 'doc.bitsmixer.bineye')),
    '3'
  );
  let renamed;
  try {
    renameSync(held, `${held}-moved`);
    renameSync(`${held}-moved`, held);
    renamed = 'renamed';
  } catch (error) {
    renamed = error.code;
  }
  expect('their folder renamed between two calls', renamed, 'renamed');
  expect('the next call', await run(server, join(held, 'doc.bitsmixer.bineye')), '3');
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
const unmoved = await hashBig(server, {
  into: [{ output: 'Digest', file: join(swap, 'first.bin') }],
});
expect(
  `with no swap, the digest written (${outcome(unmoved)})`,
  existsSync(join(swap, 'first.bin'))
    ? `${readFileSync(join(swap, 'first.bin')).length} bytes`
    : 'no file',
  '32 bytes'
);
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
// The file is opened once the digest is worked out, after the swap: then it's refused. One opened
// before lands in the folder it was checked in, moved
expect(
  'refused, or in the folder it was checked in',
  existsSync(join(written, 'swapped', 'digest.bin')) ? 'in the moved folder' : swapped,
  ['cli.write.outside', 'cli.write.outsideAllowed', 'in the moved folder']
);
// Not rmSync: some versions of Node take the link for the folder it leads to
unlinkSync(swap);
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

// ---- the edits --------------------------------------------------------------------------------

/** The edits that make a document of the SHA-256 of a text, and two texts' digests */
const add = [
  { do: 'add_node', sheet: 'Work', type: 'input', as: 'text' },
  { do: 'name_node', node: 'text', name: 'Text' },
  { do: 'set_value', node: 'text', text: 'abc' },
  { do: 'add_node', sheet: 'Work', type: 'hash.sha2.digest', as: 'hash' },
  { do: 'connect', from: 'text', to: 'hash' },
  { do: 'add_node', sheet: 'Work', type: 'monitor.hex', as: 'digest' },
  { do: 'name_node', node: 'digest', name: 'Digest' },
  { do: 'connect', from: 'hash', to: 'digest' },
];
const DIGEST = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const OTHER_DIGEST = '88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589';

console.log('# a document made and changed');
{
  const editing = startServer(['--allow-read', allowed, '--allow-write', written]);
  await editing.start();
  const made = join(written, 'made.bitsmixer.bineye');
  /** A call's outcome, and whether the file holds what it held before it */
  const after = async (file, tool, more) => {
    const before = readFileSync(file);
    const result = await editing.call(tool, { document: file, ...more });
    return {
      said: outcome(result),
      file: readFileSync(file).equals(before) ? 'as it was' : 'changed',
      content: result.structuredContent ?? {},
    };
  };
  const created = await editing.call('create_document', { document: made, sheet: 'Work' });
  const first = created.structuredContent?.revision;
  expect('a document made', outcome(created), 'ok');
  expect(
    'one made where a file is',
    (await after(made, 'create_document', {})).said,
    'mcp.tools.create_document.exists'
  );

  const edited = await after(made, 'edit_document', { revision: first, edits: add });
  expect('edits', `${edited.said}, ${edited.file}`, 'ok, changed');
  const digest = async () =>
    (await editing.call('run_document', { document: made })).structuredContent?.outputs?.[0]?.hex;
  expect('what it computes', await digest(), DIGEST);

  const stale = await after(made, 'edit_document', { revision: first, edits: add });
  expect(
    'edits of the revision before',
    `${stale.said}, ${stale.file}`,
    'mcp.revision.changed, as it was'
  );
  const { revision } = edited.content;
  const refused = await after(made, 'edit_document', {
    revision,
    edits: [
      { do: 'set_value', node: 'Text', text: 'abcd' },
      { do: 'remove_node', node: 'Nothing has this name' },
    ],
  });
  expect(
    'a list whose second edit is refused',
    `${refused.said}, ${refused.file}`,
    'mcp.edits.refused, as it was'
  );

  // Another value for the same input and back: a value kept from the run before would show
  const other = await after(made, 'edit_document', {
    revision,
    edits: [{ do: 'set_value', node: 'Text', text: 'abcd' }],
  });
  expect('the digest of another value', await digest(), OTHER_DIGEST);
  const back = await after(made, 'edit_document', {
    revision: other.content.revision,
    edits: [{ do: 'set_value', node: 'Text', text: 'abc' }],
  });
  expect('the first value again', await digest(), DIGEST);
  const arranged = await after(made, 'arrange_sheet', { revision: back.content.revision });
  expect('the sheet arranged', arranged.said, 'ok');
  const saved = await after(made, 'save_chain', {
    revision: arranged.content.revision,
    nodes: [edited.content.nodes?.hash.split('/').pop()],
    name: 'Hashing',
  });
  expect('a chain saved', `${saved.said}, ${saved.file}`, 'ok, changed');
  expect('the digest through the chain', await digest(), DIGEST);
  const remove = { do: 'remove_chain', chain: 'Hashing' };
  const used = await after(made, 'edit_document', {
    revision: saved.content.revision,
    edits: [remove],
  });
  expect('a chain in use kept', `${used.said}, ${used.file}`, 'mcp.edits.refused, as it was');
  const unused = await after(made, 'edit_document', {
    revision: saved.content.revision,
    edits: [{ do: 'remove_node', node: saved.content.instance?.split('/').pop() }, remove],
  });
  expect('a chain removed', `${unused.said}, ${unused.file}`, 'ok, changed');
  const without = await editing.call('describe_document', { document: made, full: true });
  expect('no chain left', without.structuredContent?.chains?.length ?? 0, 0);

  const read = (await editing.call('describe_document', { document: doc })).structuredContent;
  for (const [tool, more] of [
    [
      'edit_document',
      { edits: [{ do: 'rename_sheet', sheet: read?.sheets?.[0]?.name, name: 'x' }] },
    ],
    ['arrange_sheet', {}],
    ['save_chain', { nodes: ['A'], name: 'x' }],
  ]) {
    const told = await after(doc, tool, { revision: read?.revision, ...more });
    expect(
      `${tool} in a folder agents may only read`,
      `${told.said}, ${told.file}`,
      'cli.write.readOnly, as it was'
    );
  }
  const making = await editing.call('create_document', {
    document: join(allowed, 'new.bitsmixer.bineye'),
  });
  expect(
    'a document made there',
    `${outcome(making)}, ${existsSync(join(allowed, 'new.bitsmixer.bineye')) ? 'made' : 'none'}`,
    'cli.write.readOnly, none'
  );
  await editing.stop();
}

// ---- a calculator in Words ---------------------------------------------------------------------

/** A half adder with a cut of its sum, its nodes by the ids find_ops gives, none with a place */
const halfAdder = [
  { do: 'add_sheet', type: 'calculator', name: 'Adder', as: 'calc' },
  { do: 'add_node', sheet: 'calc', type: 'switch', as: 'a', name: 'A', params: { on: true } },
  { do: 'add_node', sheet: 'calc', type: 'switch', as: 'b', name: 'B' },
  { do: 'add_node', sheet: 'calc', type: 'operation.half-adder', as: 'adds' },
  { do: 'add_node', sheet: 'calc', type: 'operation.truncate', as: 'cut' },
  { do: 'add_node', sheet: 'calc', type: 'monitor.number', as: 'sum', name: 'Sum' },
  { do: 'connect', sheet: 'calc', from: 'a', to: 'adds.input-a' },
  { do: 'connect', sheet: 'calc', from: 'b', to: 'adds.input-b' },
  { do: 'connect', sheet: 'calc', from: 'adds.output', to: 'cut' },
  { do: 'connect', sheet: 'calc', from: 'cut', to: 'sum' },
];

/** The same session on a file and on the document open in a window: `call` names the document */
async function wordsSession(call, where) {
  const said = async (tool, args) => {
    const result = await call(tool, args);
    return { said: outcome(result), content: result.structuredContent ?? {} };
  };
  const found = await said('find_ops', { words: 'half adder' });
  expect(`${where}: a gate found`, found.content.found?.[0]?.id, 'operation.half-adder');
  const page = await said('describe_op', { id: 'operation.truncate' });
  expect(`${where}: its page says what adds it`, page.content.add_node?.type, 'operation.truncate');
  const read = await said('describe_document', {});
  const made = await said('edit_document', { revision: read.content.revision, edits: halfAdder });
  expect(`${where}: a calculator made`, made.said, 'ok');
  expect(
    `${where}: what is missing in it`,
    (made.content.errors ?? []).map(({ text }) => text).join('; ') || 'nothing',
    'nothing'
  );
  expect(
    `${where}: each node has a size`,
    Object.values(made.content.places ?? {}).filter(({ width, height }) => width && height).length,
    5
  );
  const sum = async () => {
    const { content } = await said('run_document', { outputs: ['Sum'] });
    const [one] = content.outputs ?? [];
    return `${one?.number} in ${one?.bits} bits`;
  };
  expect(`${where}: 1 and 0`, await sum(), '1 in 8 bits');
  const edits = [
    { do: 'set_value', sheet: 'Adder', node: 'B', value: 'on' },
    { do: 'set_param', node: made.content.nodes?.cut, param: 'targetBits', value: 16 },
  ];
  const set = await said('edit_document', { revision: made.content.revision, edits });
  expect(`${where}: a switch and a width set`, set.said, 'ok');
  expect(`${where}: 1 and 1`, await sum(), '0 in 16 bits');
  const arrange = revision => said('arrange_sheet', { revision, sheet: 'Adder' });
  const once = await arrange(set.content.revision);
  const twice = await arrange(once.content.revision);
  expect(
    `${where}: arranged, and again`,
    `${once.said}, moved ${twice.content.moved}`,
    'ok, moved 0'
  );
  const none = await said('arrange_sheet', {
    revision: twice.content.revision,
    sheet: read.content.sheets?.[0]?.name,
  });
  expect(`${where}: a number sheet arranged`, none.said, 'mcp.edits.words.arrangeNumber');
  const cut = { do: 'set_param', node: made.content.nodes?.cut, param: 'targetBits', value: 7 };
  const refused = await said('edit_document', { revision: twice.content.revision, edits: [cut] });
  expect(`${where}: a width there isn't`, refused.said, 'mcp.edits.refused');
  return twice.content;
}

console.log('# a calculator in Words');
const wordsFile = join(written, 'adder.words.bineye');
{
  const server = startServer(['--allow-write', written]);
  await server.start();
  const made = await server.call('create_document', { document: wordsFile });
  expect('a Words document made', outcome(made), 'ok');
  await wordsSession((tool, args) => {
    const alone = tool === 'find_ops' || tool === 'describe_op';
    return server.call(tool, alone ? args : { document: wordsFile, ...args });
  }, 'in its file');
  await server.stop();
}

// ---- a document open in BinEye -----------------------------------------------------------------

const pngSize = bytes =>
  bytes.toString('latin1', 1, 4) === 'PNG'
    ? `${bytes.readUInt32BE(16)} × ${bytes.readUInt32BE(20)}`
    : 'no PNG';

if (options.app) {
  console.log('# a document open in BinEye');
  const file = join(written, 'open.bitsmixer.bineye');
  const live = startServer(['--allow-write', written]);
  // Asked for nothing here: the user said "Always allow" to it
  const storage = join(data, 'storage.json');
  const kept = { ...JSON.parse(readFileSync(storage, 'utf8')) };
  kept['bineye.agents.allowed'] = JSON.stringify(['check-mcp']);
  // The question of a first start would be a dialog that keeps the agent waiting
  kept['app-settings'] = JSON.stringify({ version: 1, updates: { check: 'no' } });
  writeFileSync(storage, JSON.stringify(kept));
  await live.start();
  const made = await live.call('create_document', { document: file, sheet: 'Work' });
  expect('a document made in a file', outcome(made), 'ok');
  const window = spawn(resolve(options.app), [file], {
    env: { ...env, WEBVIEW2_USER_DATA_FOLDER: at('webview') },
    stdio: 'ignore',
  });
  const gone = new Promise(done => window.on('exit', done));
  let failed = null;
  window.on('error', error => (failed = error));
  try {
    let id;
    let listed;
    for (const until = Date.now() + 60_000; !id && !failed && Date.now() < until; ) {
      listed = (await live.call('list_open', {})).structuredContent;
      id = listed?.windows?.flatMap(one => one.documents ?? [])[0]?.id;
      if (!id) await new Promise(done => setTimeout(done, 250));
    }
    expect('open in a window', id ? 'listed' : String(failed ?? JSON.stringify(listed)), 'listed');
    const bytes = readFileSync(file);
    const onDisk = () => (readFileSync(file).equals(bytes) ? 'as it was' : 'changed');
    const change = async (tool, args, document = id) => {
      const result = await live.call(tool, { document, ...args });
      return { said: outcome(result), content: result.structuredContent ?? {} };
    };
    const digest = async (document = id) =>
      (await live.call('run_document', { document })).structuredContent?.outputs?.[0]?.hex;
    /** A picture in a reply: a PNG as large as the reply says, or why there is none */
    const picture = async (document, args) => {
      const result = await live.call('export_sheet', { document, ...args });
      const image = result.content?.find(({ type }) => type === 'image')?.data;
      if (!image) return outcome(result);
      const { width, height } = result.structuredContent;
      const size = pngSize(Buffer.from(image, 'base64'));
      return size === `${width} × ${height}`
        ? 'a PNG of its size'
        : `${size}, not ${width} × ${height}`;
    };
    const read = await change('describe_document', {});
    const built = await change('edit_document', { revision: read.content.revision, edits: add });
    expect('edits', `${built.said}, ${onDisk()}`, 'ok, as it was');
    expect('what it computes', await digest(), DIGEST);
    expect('by its path, the same', await digest(file), DIGEST);
    const { revision } = built.content;
    const set = text => ({ revision, edits: [{ do: 'set_value', node: 'Text', text }] });
    expect(
      'a list whose second edit is refused',
      (
        await change('edit_document', {
          revision,
          edits: [...set('abcd').edits, { do: 'remove_node', node: 'Nothing has this name' }],
        })
      ).said,
      'mcp.edits.refused'
    );
    expect('and what it computes then', await digest(), DIGEST);
    expect('another value', (await change('edit_document', set('abcd'))).said, 'ok');
    expect('its digest', await digest(), OTHER_DIGEST);
    expect(
      'the same value over the revision before',
      (await change('edit_document', set('abc'))).said,
      'mcp.app.collided'
    );
    expect('taken back', (await change('undo', {})).said, 'ok');
    expect('the first digest again', await digest(), DIGEST);
    const now = (await change('describe_document', {})).content.revision;
    const arranged = await change('arrange_sheet', { revision: now });
    expect('the sheet arranged', arranged.said, 'ok');
    const chained = await change('save_chain', {
      revision: arranged.content.revision ?? now,
      nodes: [built.content.nodes?.hash.split('/').pop()],
      name: 'Hashing',
    });
    expect('a chain saved', chained.said, 'ok');
    expect(
      'the digest through the chain',
      `${await digest()}, ${onDisk()}`,
      `${DIGEST}, as it was`
    );
    const remove = { do: 'remove_chain', chain: 'Hashing' };
    const edited = (edits, revision) => change('edit_document', { revision, edits });
    const used = await edited([remove], chained.content.revision);
    expect('a chain in use kept', used.said, 'mcp.edits.refused');
    const node = chained.content.instance?.split('/').pop();
    const unused = await edited([{ do: 'remove_node', node }, remove], chained.content.revision);
    expect('a chain removed', unused.said, 'ok');
    const without = await change('describe_document', { full: true });
    expect('no chain left', without.content.chains?.length ?? 0, 0);
    expect('taken back', (await change('undo', {})).said, 'ok');
    expect('the digest through the chain again', await digest(), DIGEST);
    expect(
      'not closed while unsaved',
      (await change('close_document', {})).said,
      'mcp.app.unsaved'
    );
    expect('saved', `${(await change('save_document', {})).said}, ${onDisk()}`, 'ok, changed');
    expect(
      'a new file where one is',
      (await change('save_document', { path: join(written, 'made.bitsmixer.bineye') })).said,
      'mcp.tools.create_document.exists'
    );
    expect('closed', (await change('close_document', {})).said, 'ok');
    expect('its id then', (await change('describe_document', {})).said, 'mcp.app.documentGone');
    expect('the digest from its file', await digest(file), DIGEST);

    const recent = (await live.call('list_recent', {})).structuredContent?.documents ?? [];
    const kept = recent.find(one => one.name === basename(file));
    expect('among the documents used last', `${kept?.tool}, ${kept?.open}`, 'bitsmixer, undefined');
    expect('where it is isn’t said', JSON.stringify(recent).includes(written), false);
    const reopened = await live.call('open_recent', { id: kept?.id });
    expect('opened from there', outcome(reopened), 'ok');
    const reopenedId = reopened.structuredContent?.openId;
    for (const { id: sheet } of (await change('describe_document', {}, reopenedId)).content
      .sheets ?? [])
      expect(`a picture of ${sheet}`, await picture(reopenedId, { sheet }), 'a PNG of its size');
    const svg = join(written, 'sheet.svg');
    const drawn = (await live.call('export_sheet', { document: reopenedId, file: svg }))
      .structuredContent;
    const isWhole = Number.isInteger(drawn?.width) && Number.isInteger(drawn?.height);
    expect('its size in whole pixels, as its schema says', isWhole, true);
    expect('an SVG file', readFileSync(svg, 'utf8').slice(0, 4), '<svg');
    expect('the document then', onDisk(), 'changed');
    const kind = (await change('close_document', {}, reopenedId)).said;
    expect('closed unchanged by it', kind, 'ok');

    const held = join(written, 'held.bitsmixer.bineye');
    const entry = 'sources/src-a/1.bin';
    const bytesIn = Buffer.alloc(100_000, 0x5a);
    const manifest = structuredClone(distance);
    manifest.sources = manifest.sources.map(source =>
      source.id === 'src-a'
        ? {
            ...{ id: 'src-a', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex' },
            ...{ size: bytesIn.length, entry, masking: null },
          }
        : source
    );
    writeFileSync(held, containerBytes(manifest, { [entry]: bytesIn }));
    const opened = (await live.call('open_app', { document: held })).structuredContent;
    const tail = await change(
      'read_value',
      { output: 'A', offset: bytesIn.length - 4, length: 4 },
      opened?.openId
    );
    expect('bytes its file holds', tail.content.text ?? tail.said, 'ZZZZ');

    const words = join(written, 'open.words.bineye');
    await live.call('create_document', { document: words });
    const there = (await live.call('open_app', { document: words })).structuredContent;
    const last = await wordsSession((tool, args) => {
      const alone = tool === 'find_ops' || tool === 'describe_op';
      return live.call(tool, alone ? args : { document: there?.openId, ...args });
    }, 'in a window');
    const back = await change('undo', {}, there?.openId);
    const again = await change('describe_document', {}, there?.openId);
    for (const { id: sheet, name } of again.content.sheets ?? [])
      expect(
        `a picture of the sheet ${name} of Words`,
        await picture(there?.openId, { sheet }),
        name === 'Adder' ? 'a PNG of its size' : 'mcp.app.pictureNumber'
      );
    const png = join(written, 'adder.png');
    const whole = { document: there?.openId, sheet: 'Adder', file: png, scale: 1 };
    const { width, height } = (await live.call('export_sheet', whole)).structuredContent ?? {};
    expect('a PNG file', pngSize(readFileSync(png)), `${width} × ${height}`);
    expect(
      'in a window: undone',
      `${back.said}, ${again.content.revision !== last.revision}`,
      'ok, true'
    );
  } finally {
    window.kill();
    await Promise.race([gone, new Promise(done => setTimeout(done, 5000))]);
  }
  await live.stop();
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
