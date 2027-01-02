// What `run` gives of a document's secrets, from outside: every way to give the values and to ask
// for results, in text, json and raw, with files, Checks, Reports and a batch. All that it prints and
// writes is searched for the secrets' values, and for what is made with them where a result isn't
// shown: as they are, in hex, in Base64 and in UTF-16. The same search finds them where they are
// shown.
//
// Usage: node scripts/cli/check-secrets.mjs --program <bineye-cli> --work <folder> [--verbose]
// `--verbose` prints each run.

import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { containerBytes } from './container.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    verbose: { type: 'boolean' },
    // What check-package.mjs gives every check: this one's document is its own
    documents: { type: 'string' },
  },
});
if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);

/** No run takes longer: one that does is stuck */
const TIMEOUT_MS = 60_000;

// ---- The values, and what is made with them ----------------------------------------------------

const KEY = 'Zq7#kλειδί-w9X!pL2';
const SALT = 'f3a19c5e7b2d8846';
const SPARE = 'Spare-Vb3$tQ8zR1';
const PASSWORD = 'Mό-word-of-the-doc5';
const DEVICE = 'Dv4&-ours-Nh5%uW2';
const MASTER = 'Mαster-of-9-keys?';
const MESSAGE = 'an ordinary message';
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const SIGNATURE = hmac(KEY, MESSAGE).toString('hex');
const SALTED = hmac(Buffer.from(SALT, 'hex'), KEY).toString('hex');

/** The parts of a value that nothing else has: an error can quote a piece of it */
const PIECE = 6;
function* pieces(bytes) {
  for (let at = 0; at + PIECE <= bytes.length; at++) yield bytes.subarray(at, at + PIECE);
}

/** Where a value is in `found`, in any of the forms; null for nowhere */
function traceOf(value, found) {
  const text = found.toString('latin1');
  const lower = text.toLowerCase().replace(/[\s:]/g, '');
  const whole = Buffer.from(value);
  for (const piece of pieces(whole)) if (found.includes(piece)) return 'as it is';
  for (const piece of pieces(Buffer.from(value, 'utf16le')))
    if (found.includes(piece)) return 'in UTF-16';
  for (const piece of pieces(whole)) if (lower.includes(piece.toString('hex'))) return 'in hex';
  // Three bytes are four characters, from each of the three places a group can begin at
  for (const from of [0, 1, 2]) {
    const base64 = whole.subarray(from, whole.length - ((whole.length - from) % 3));
    if (text.includes(base64.toString('base64'))) return 'in Base64';
  }
  return null;
}

const SECRETS = { KEY, SALT, SPARE, PASSWORD, DEVICE, MASTER };
const MADE = { SIGNATURE, SALTED };

// ---- The document ------------------------------------------------------------------------------

const AT = { x: 0, y: 0 };
const SIZE = { width: 400, height: 200 };
const op = (id, name) => ({ id, type: 'op', ...AT, op: name, opVersion: 1, params: {}, forms: {} });
const view = (id, monitorType, name, more = {}) => ({
  ...{ id, type: 'monitor', ...AT, ...SIZE, monitorType, name },
  ...more,
});
const check = (id, name, against) =>
  view(id, 'check', name, {
    ...{ kindVersion: 1, checkVersion: 1, inputs: ['a', 'b'] },
    rows: [{ id: 'r1', test: 'eq', what: { input: 'a', prop: 'value' }, against }],
  });
const wire = (from, to, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});
const manifest = {
  ...{ tool: 'bitsmixer', version: 1, id: 'doc-secrets' },
  sheets: [
    {
      ...{ id: 'sheet-1', displayName: 'Signing', zoom: 1, pan: AT },
      nodes: [
        { id: 'key', type: 'secret', ...AT, name: 'API_KEY', form: 'text' },
        { id: 'salt', type: 'secret', ...AT, name: 'SALT', form: 'hex' },
        { id: 'message', type: 'input', ...AT, source: 'src-message', name: 'Message' },
        { id: 'expected', type: 'input', ...AT, source: 'src-expected' },
        op('mac', 'hash.hmac.digest'),
        op('mac-hex', 'encode.hex.encode'),
        op('salted', 'hash.hmac.digest'),
        op('salted-hex', 'encode.hex.encode'),
        op('broken', 'encode.base64.decode'),
        view('v-key', 'hex', 'Key'),
        view('v-signature', 'text', 'Signature'),
        view('v-salted', 'text', 'Salted'),
        view('v-broken', 'hex', 'Broken'),
        view('v-plain', 'text', 'Plain'),
        view('v-entropy', 'entropy', 'Bytes', { kindVersion: 1, mode: 'frequency' }),
        view('v-diff', 'diff', 'Compared', { kindVersion: 1, mode: 'lines' }),
        view('v-save', 'save', 'Saved', { kindVersion: 1 }),
        view('v-report', 'report', 'Report', {
          ...{ kindVersion: 1, syntax: 'brace', mode: 'preview', images: [] },
          text: 'Key {key}, signature {signature}, message {message}.',
          slots: [{ name: 'key' }, { name: 'signature' }, { name: 'message' }],
        }),
        check('c-right', 'Signed', { kind: 'input', operand: { input: 'b', prop: 'value' } }),
        check('c-wrong', 'Another key', { kind: 'typed', text: 'another' }),
      ],
      edges: [
        wire('message', 'mac'),
        wire('key', 'mac', 'key'),
        wire('mac', 'mac-hex'),
        wire('mac-hex', 'v-signature'),
        wire('key', 'salted'),
        wire('salt', 'salted', 'key'),
        wire('salted', 'salted-hex'),
        wire('salted-hex', 'v-salted'),
        wire('key', 'broken'),
        wire('broken', 'v-broken'),
        wire('key', 'v-key'),
        wire('message', 'v-plain'),
        wire('key', 'v-entropy'),
        wire('key', 'v-diff', 'a'),
        wire('message', 'v-diff', 'b'),
        wire('mac-hex', 'v-save'),
        wire('key', 'v-report', 'slot:key'),
        wire('mac-hex', 'v-report', 'slot:signature'),
        wire('message', 'v-report', 'slot:message'),
        wire('mac-hex', 'c-right', 'a'),
        wire('expected', 'c-right', 'b'),
        wire('key', 'c-wrong', 'a'),
      ],
    },
  ],
  sources: [
    {
      ...{ id: 'src-message', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' },
      value: MESSAGE,
    },
    {
      ...{ id: 'src-expected', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' },
      value: SIGNATURE,
    },
  ],
};

/** KEY and SALT with PASSWORD, as `scripts/bitsmixer/document-secrets-oracle.mjs --make` gives them */
const BLOCK = {
  version: 1,
  key: {
    derivation: 'argon2id',
    memory: 65536,
    passes: 3,
    lanes: 4,
    salt: 'TPo10pAHb1WcOXd8h8xzTg==',
    check: 'NY16gwjWrzGHt72+rIilDg==',
  },
  names: ['API_KEY', 'SALT'],
  nonce: '3Ivj1nvJ1LyghVan',
  values:
    'KY9NuNuk+3/g32603Pfjs5AxnDiQBQGA6iERJ6cftlxvFhbdxsamI0a+cVg9lPEJRsuM3ooDc4/6Tkse2++Y3Fc/bIhBQUucLquvF37sg5iXq9ykxXriSHu//lo+l9We47dZR26NiubD5DwKhtkNuaH2zhyp25GvOeJPzCXvu7t1gM2iqD6iLRH/6Uhoq32O2KPPGTMmiUO0qlYVrzwBv2m5YEQFpk5PujEyRgs5OPqQ4DpqvglbutwZvM6AqlpanrSEQVV/O7XmjxuRzkltqXUoc/Or1eLz8/00Uq9COfoybUqq+Nc5VghOtFMXdCnVDp4Vr7LSPvMpDXSRcml4s+ky00ltSEXqVDSKC4mts9/jcOXm3g==',
};

/**
 * The secrets on this computer: DEVICE for API_KEY and for NOT_HERE, and SALT, with MASTER. Made by
 * the page of the format (docs/en/architecture/formats/DEVICE_SECRETS.md) with Node's own crypto, and
 * `scripts/bitsmixer/device-secrets-oracle.mjs --read <file> --password <text>` reads it
 */
const STORE = [
  '{"version":1,"id":"2a24d65229d6a12a4d445c31d498f831",',
  '"key":{"by":"password","derivation":"argon2id","memory":65536,"passes":3,"lanes":4,"salt":"1JMufVOWlxN9KXeA0QIp8w=="},',
  '"secrets":[{"id":"c0ffee00000000000000000000000001","name":"API_KEY","changed":1798740000000},',
  '{"id":"c0ffee00000000000000000000000002","name":"SALT","changed":1798740000000},',
  '{"id":"c0ffee00000000000000000000000003","name":"NOT_HERE","changed":1798740000000}],',
  '"nonce":"iYpiGtKax6NZjQ2o",',
  '"values":"MD65VC5Lf0pzPKqh/tusnnyl2PqGGz91RcCnU4gvYqlHZS7TbjsILY7EWBRotXT/+ASkX5LmujgcWvv1IzI62nZB4smkMKJihwZ4kn9rzsuYo/AtadrH+PFI2qsOD+4OkF8m0Ty40oX0quLTb4i+W9iXaxAZzh26cDTPDEr6wex8GPZS5xasjzuJkLlHayD6jOzk4sgZx/m01gGIv4hSG/6eG2CPtt71Uce7EZVqNXdxLbbx4znlvzr+Yd5MEPgRk/4pbiP/yjlh4VLn0XDyrhNkuQ=="}',
].join('');

// ---- The runs ----------------------------------------------------------------------------------

rmSync(work, { recursive: true, force: true });
for (const folder of ['data', 'in', 'out']) mkdirSync(join(work, folder), { recursive: true });
const put = (file, bytes) => writeFileSync(join(work, file), bytes);
put('doc.bitsmixer.bineye', containerBytes(manifest));
for (const [name, secrets] of [
  ['kept', BLOCK],
  ['newer', { version: 2, names: ['API_KEY'] }],
  ['damaged', { ...BLOCK, names: ['API_KEY'] }],
])
  put(`${name}.bitsmixer.bineye`, containerBytes({ ...manifest, secrets }));
const DOTENV = `# keys\nexport API_KEY='${KEY}'\nSALT=${SALT}\nSPARE=${SPARE}\n`;
put('.env', DOTENV);
put('κλειδιά é.env', DOTENV);
put('lacks.env', `API_KEY: ${KEY}\nSPARE=${SPARE}\nSALT="$\{SPARE}"\n`);
put('forms.env', `API_KEY=\nSALT=${SPARE}\n`);
put('other.env', `API_KEY=${SPARE}\nSALT=${SALT}\n`);
put('latin1.env', Buffer.from(`API_KEY=${SPARE}\u00e9\n`, 'latin1'));
put('large.env', `API_KEY=${SPARE}\n${'#'.repeat(1024 * 1024)}`);
put('in/one.txt', MESSAGE);
put('in/two.txt', 'another message');

const env = {
  ...process.env,
  // The program's own data folder is the work folder's: never the user's
  ...{ APPDATA: join(work, 'data'), LOCALAPPDATA: join(work, 'data') },
  ...{ XDG_DATA_HOME: join(work, 'data'), HOME: join(work, 'data') },
  ...{ API_KEY: KEY, SALT_HEX: SALT, ΚΛΕΙΔΊ_ñ: KEY, EMPTY_ONE: '', SPARE_ONE: SPARE },
  ...{ DOC_PASSWORD: PASSWORD, MASTER_PASSWORD: MASTER },
};
const FILE = ['--secrets-file', '.env'];
const HINT = (name, names = 'secret API_KEY') =>
  `“${name}” is made with the ${names}. Add --show-secret ${name} to give it anyway.`;
const usage = text => `bineye-cli: ${text}`;
const HELP = 'For help: bineye-cli run --help';

let failures = 0;
const fail = (title, text) => {
  failures += 1;
  console.log(`FAIL ${title}: ${text}`);
};

/** What a run printed and wrote, with the files of `out` taken away again */
function ran(args) {
  const { status, stdout, stderr } = spawnSync(program, args, {
    ...{ env, cwd: work, timeout: TIMEOUT_MS },
  });
  const written = Object.fromEntries(
    readdirSync(join(work, 'out')).map(name => [name, readFileSync(join(work, 'out', name))])
  );
  rmSync(join(work, 'out'), { recursive: true });
  mkdirSync(join(work, 'out'));
  return { status, stdout, stderr, written };
}

/** The values that a run has, in what it printed or in its files, each with where */
function tracesIn({ stdout, stderr, written }) {
  const found = new Map();
  for (const [place, bytes] of Object.entries({ stdout, stderr, ...written }))
    for (const [name, value] of Object.entries({ ...SECRETS, ...MADE })) {
      const how = traceOf(value, bytes);
      if (how) found.set(name, `${name} ${how} in ${place}`);
    }
  return found;
}

/**
 * One run. `out` and `err`: what it prints, or a part of it; `json`: what is right of its result;
 * `files`: what it writes, by name; `shows`: the values that are there, and no other may be
 */
function expect(title, args, { exit = 0, out, err, json, files = {}, shows = [] }) {
  const got = ran(args);
  const [stdout, stderr] = [got.stdout, got.stderr].map(text =>
    String(text).replace(/\r\n/g, '\n')
  );
  if (options.verbose)
    console.log(`\n$ ${args.join(' ')}\n${stdout}[stderr]\n${stderr}[exit ${got.status}]`);
  if (got.status !== exit) fail(title, `ended with ${got.status}, not ${exit}: ${stderr}`);
  const isSaid = (said, all) => (said instanceof RegExp ? said.test(all) : said === all);
  if (out !== undefined && !isSaid(out, stdout)) fail(title, `printed ${JSON.stringify(stdout)}`);
  const wanted = Array.isArray(err) ? err.map(line => `${line}\n`).join('') : err;
  if (wanted !== undefined && !isSaid(wanted, stderr))
    fail(title, `said ${JSON.stringify(stderr)}`);
  if (json) {
    const problem = json(JSON.parse(stdout));
    if (problem) fail(title, problem);
  }
  const names = Object.keys(got.written).sort();
  if (names.join() !== Object.keys(files).sort().join()) fail(title, `wrote ${names.join(', ')}`);
  for (const [name, text] of Object.entries(files))
    if (!isSaid(text, String(got.written[name]))) fail(title, `${name} is another file`);
  const traces = tracesIn(got);
  for (const [name, where] of traces) if (!shows.includes(name)) fail(title, `there is ${where}`);
  // The search finds what is there
  for (const name of shows) if (!traces.has(name)) fail(title, `${name} isn't found`);
}

const DOC = 'doc.bitsmixer.bineye';
const run = (...args) => ['run', DOC, ...args];
/** What is right of a covered result in JSON: its names, its type and nothing of its value */
const isCovered = (output, names) => {
  const { sheet: _sheet, sheetId: _sheetId, name, id: _id, type: _type, covered, ...rest } = output;
  void [_sheet, _sheetId, _id, _type];
  return Object.keys(rest).length || covered?.join() !== names.join()
    ? `“${name}” is ${JSON.stringify(output)}`
    : null;
};
const COVERED = {
  ...{ Key: ['API_KEY'], Signature: ['API_KEY'], Salted: ['API_KEY', 'SALT'], Broken: ['API_KEY'] },
  ...{ Bytes: ['API_KEY'], Compared: ['API_KEY'], Saved: ['API_KEY'] },
};
const allCovered = ({ ok, outputs }) =>
  ok
    ? 'ok is true'
    : (outputs
        .filter(({ name }) => name in COVERED)
        .map(output => isCovered(output, COVERED[output.name]))
        .find(Boolean) ??
      (outputs.filter(({ covered }) => covered).length === Object.keys(COVERED).length
        ? null
        : 'another number of covered results'));

const NO_VALUE = '“Signature” has no value: API_KEY is a secret and has no value here';
const WAYS =
  '“API_KEY”: It has no value. Give it with --secret-env API_KEY or --secrets-file FILE.';
expect('no value for a secret', run('--out', 'Signature', '--out', 'Plain'), {
  ...{ exit: 1, out: `Plain: ${MESSAGE}\n`, err: [NO_VALUE, WAYS] },
});

// Covered results
expect('a covered result, in text', run('--out', 'Signature', '--out', 'Plain', ...FILE), {
  ...{ exit: 1, out: `Plain: ${MESSAGE}\n`, err: [HINT('Signature')] },
});
expect('two secrets', run('--out', 'Salted', ...FILE), {
  ...{ exit: 1, out: '', err: [HINT('Salted', 'secrets API_KEY and SALT')] },
});
expect('every named result, in text', run(...FILE), { exit: 1 });
expect('every result, in text', run('--all', ...FILE), { exit: 1 });
expect('every named result, in json', run('--format', 'json', ...FILE), {
  ...{ exit: 1, json: allCovered },
});
expect('every result, in json', run('--all', '--checks', '--format', 'json', ...FILE), { exit: 1 });
expect('a covered result, raw', run('--out', 'Signature', '--format', 'raw', ...FILE), {
  ...{ exit: 1, out: '', err: [HINT('Signature')] },
});
expect('one by its id', run('--out-id', 'sheet-1/mac', ...FILE), {
  ...{ exit: 1, out: '', err: /Add --show-secret sheet-1\/mac\.out to give it anyway/ },
});

// Shown results
const SHOW = ['--show-secret', 'Signature'];
const signature = run('--out', 'Signature', ...SHOW);
const SHOWN = { out: SIGNATURE, err: '', shows: ['SIGNATURE'] };
expect('a shown result, in text', [...signature, ...FILE], SHOWN);
expect('a shown result, raw', [...signature, ...FILE, '--format', 'raw'], SHOWN);
expect('a shown result, in json', [...signature, ...FILE, '--format', 'json'], {
  json: ({ ok, outputs: [{ text, covered }] }) =>
    ok && text === SIGNATURE && !covered ? null : 'another result',
  shows: ['SIGNATURE'],
});
expect('a secret’s own value, shown', run('--out', 'Key', '--show-secret', 'Key', ...FILE), {
  ...{ out: KEY, shows: ['KEY'] },
});
expect('one shown among covered ones', run('--format', 'json', ...SHOW, ...FILE), {
  ...{ exit: 1, shows: ['SIGNATURE'] },
  json: ({ outputs }) =>
    outputs.filter(({ covered }) => covered).length === Object.keys(COVERED).length - 1
      ? null
      : 'more than one is shown',
});
expect(
  'one shown by its id',
  run('--out-id', 'sheet-1/mac', '--show-secret', 'sheet-1/mac', ...FILE),
  {
    shows: ['SIGNATURE'],
  }
);
expect('an error of a covered value', run('--out', 'Broken', ...FILE), {
  ...{ exit: 1, out: '', err: [HINT('Broken')] },
});
expect('the same error, shown', run('--out', 'Broken', '--show-secret', 'Broken', ...FILE), {
  ...{ exit: 1, out: '', err: /^“Broken” has no value: Base64 decode: / },
});

// The environment
expect('from the environment', [...signature, '--secret-env', 'API_KEY'], SHOWN);
expect('from another variable', [...signature, '--secret-env', 'API_KEY=ΚΛΕΙΔΊ_ñ'], SHOWN);
expect(
  'the environment over the file',
  [...signature, '--secrets-file', 'other.env', '--secret-env', 'API_KEY'],
  SHOWN
);
expect(
  'two from the environment',
  run(
    '--out',
    'Salted',
    '--show-secret',
    'Salted',
    '--secret-env',
    'API_KEY',
    '--secret-env',
    'SALT=SALT_HEX'
  ),
  { out: SALTED, err: '', shows: ['SALTED'] }
);
expect('a path outside ASCII', [...signature, '--secrets-file', 'κλειδιά é.env'], SHOWN);

// What can't be used
const refused = (title, args, err) => expect(title, args, { exit: 2, out: '', err });
const asked = (...args) => run('--out', 'Signature', ...args);
refused('a variable that isn’t set', asked('--secret-env', 'SALT'), [
  usage('The environment variable SALT isn’t set.'),
]);
refused('a value in place of a variable', asked('--secret-env', `API_KEY=${KEY}`), [
  usage(
    'For API_KEY: there is no environment variable with the name after the =. Put the variable’s name there, never the value.'
  ),
]);
const KNOWN = ['  --secret-env API_KEY', '  --secret-env SALT'];
refused('a secret the document doesn’t have', asked('--secret-env', 'API_KY'), [
  usage('The document has no secret with that name. Did you mean “API_KEY”? It has these:'),
  ...KNOWN,
]);
refused('a value in place of a name', asked('--secret-env', KEY), [
  usage('The document has no secret with that name. It has these:'),
  ...KNOWN,
]);
refused('an empty variable', asked('--secret-env', 'API_KEY=EMPTY_ONE'), [
  usage('The environment variable for API_KEY is empty.'),
]);
refused('a variable that isn’t hex', asked('--secret-env', 'SALT=SPARE_ONE'), [
  usage('The environment variable for SALT isn’t hex.'),
]);
refused('one secret twice', asked('--secret-env', 'API_KEY', '--secret-env', 'API_KEY=SPARE_ONE'), [
  usage('“API_KEY” is set twice. Give it one value.'),
]);
for (const args of [['--secret', `API_KEY=${KEY}`], [`--secret=${KEY}`]])
  refused(`${args.length} words with --secret`, asked(...args), [
    usage(
      'There is no option --secret, as a value typed in a command stays in the shell’s history. Name an environment variable with --secret-env NAME, or a file with --secrets-file FILE.'
    ),
    HELP,
  ]);
refused('a value after a name', asked('--secret-env', 'API_KEY', KEY), /There is a word too many/);
refused('a value for an input', asked('--in', `API_KEY=${KEY}`), [
  usage(
    '“API_KEY” is a secret of the document. Give its value with --secret-env or --secrets-file.'
  ),
]);
refused(
  'a value in place of a file',
  asked('--secrets-file', `API_KEY=${KEY}`),
  /There is no file/
);
refused('a file that isn’t there', asked('--secrets-file', 'none.env'), [
  usage('There is no file at none.env.'),
]);
refused('a file that is too large', asked('--secrets-file', 'large.env'), [
  usage('large.env is too large for a file of secrets: 1 MB is the most.'),
]);
refused('a file that isn’t UTF-8', asked('--secrets-file', 'latin1.env'), [
  usage('latin1.env isn’t UTF-8 text.'),
]);
refused('a Check to show', run('--all', ...FILE, '--show-secret', 'Signed'), [
  usage('“Signed” is a Check: it says whether it passed, and never the value.'),
]);
refused('a result to show that isn’t asked for', run('--out', 'Plain', ...FILE, ...SHOW), [
  usage('“Signature” isn’t among the results asked for. Add --out Signature.'),
]);
refused('an agent’s server', ['mcp', ...FILE], /mcp has no option --secrets-file/);

// What the file lacks
expect('a file without the values', run('--out', 'Salted', '--secrets-file', 'lacks.env'), {
  ...{ exit: 1, out: '' },
  err: /“API_KEY”: It isn’t in lacks\.env\. Line 1 couldn’t be read\.\n“SALT”: Line 3 of lacks\.env has a \$ /,
});
expect('a file with values that don’t fit', run('--out', 'Salted', '--secrets-file', 'forms.env'), {
  ...{ exit: 1, out: '' },
  err: /“API_KEY”: It has no value in forms\.env\.\n“SALT”: Its value in forms\.env isn’t hex\./,
});
expect(
  'nothing of a secret that no result needs',
  run('--out', 'Plain', '--secrets-file', 'lacks.env'),
  {
    ...{ out: MESSAGE, err: '' },
  }
);

// Files
const into = (name, file) => ['--out', `${name}=out/${file}`, '--allow-writes'];
expect('a covered result into a file', run(...into('Signature', 's.txt'), ...FILE), {
  ...{ exit: 1, out: '', err: [HINT('Signature')] },
});
expect('a shown result into a file', run(...into('Signature', 's.txt'), ...SHOW, ...FILE), {
  ...{ files: { 's.txt': SIGNATURE }, shows: ['SIGNATURE'] },
});
expect('a covered Save to file', run(...into('Saved', 's.txt'), ...FILE, '--format', 'json'), {
  ...{ exit: 1, json: ({ outputs: [saved] }) => isCovered(saved, ['API_KEY']) },
});
expect('a shown Save to file', run(...into('Saved', 's.txt'), '--show-secret', 'Saved', ...FILE), {
  ...{ files: { 's.txt': SIGNATURE }, shows: ['SIGNATURE'] },
});
for (const file of ['r.md', 'r.html']) {
  expect(`a Report into ${file}`, run(...into('Report', file), ...FILE), {
    files: { [file]: new RegExp(`\\(covered\\)[^]*\\(covered\\)[^]*${MESSAGE}`) },
  });
  expect(
    `a shown Report into ${file}`,
    run(...into('Report', file), '--show-secret', 'Report', ...FILE),
    {
      ...{ files: { [file]: new RegExp(SIGNATURE) }, shows: ['KEY', 'SIGNATURE'] },
    }
  );
}
expect('a Report', run('--out', 'Report', ...FILE), {
  out: new RegExp(`^Key \\(covered\\), signature \\(covered\\), message ${MESSAGE}\\.`),
});
refused(
  'a result over the file of secrets',
  run('--out', 'Plain=.env', '--allow-writes', '--overwrite', ...FILE),
  [
    usage(
      '.env is the file with the secrets, which this run reads: a result can’t be written over it. Write the result to another file.'
    ),
  ]
);

// Checks
const CHECKS = /^2 Checks: 1 passed, 1 failed\n {2}Signing, Another key: .*: Covered\n$/;
expect('the Checks, in text', run('--checks', ...FILE), { exit: 1, out: '', err: CHECKS });
expect('the Checks, in json', run('--checks', '--format', 'json', ...FILE), {
  exit: 1,
  json: ({ checks }) =>
    checks.map(({ check }) => check.passed).join() === 'true,false' ? null : 'another result',
});
expect('the Checks beside a shown result', [...signature, '--checks', ...FILE], {
  ...{ exit: 1, out: SIGNATURE, err: CHECKS, shows: ['SIGNATURE'] },
});

// A batch
const each = (...args) =>
  run('--each', 'in/*.txt', '--in-each', 'Message', '--out', 'Signature', ...args);
expect('a batch', each(...FILE), {
  exit: 1,
  out: /one\.txt: Signature: Covered: made with API_KEY\n.*two\.txt: Signature: Covered: made with API_KEY\n2 files: 0 done/,
  err: [HINT('Signature')],
});
expect('a batch, in json', each('--checks', '--format', 'json', ...FILE), { exit: 1 });
expect('a shown batch', each(...SHOW, ...FILE), {
  ...{ out: new RegExp(`one\\.txt: Signature = ${SIGNATURE.slice(0, 60)}`), shows: ['SIGNATURE'] },
});
expect(
  'a shown batch into files',
  run(
    '--each',
    'in/*.txt',
    '--in-each',
    'Message',
    ...into('Signature', '{name}.txt'),
    ...SHOW,
    ...FILE
  ),
  {
    files: {
      'one.txt': SIGNATURE,
      'two.txt': hmac(KEY, 'another message').toString('hex'),
    },
    shows: ['SIGNATURE'],
  }
);

// What the document keeps itself, with a password
const KEPT = 'kept.bitsmixer.bineye';
const OPENS = ['--password-env', 'DOC_PASSWORD'];
const kept = (...args) => ['run', KEPT, ...args];
const inDocument = name =>
  `“${name}”: It is kept in the document. Give the document’s password with --password-env NAME, or a value with --secret-env ${name}.`;
expect('a kept secret without the password', kept('--out', 'Signature'), {
  ...{ exit: 1, out: '', err: [NO_VALUE, inDocument('API_KEY')] },
});
expect('two of them', kept('--out', 'Salted'), {
  ...{ exit: 1, out: '' },
  err: new RegExp(`${inDocument('API_KEY')}\n${inDocument('SALT')}\n$`),
});
expect('a covered result of a kept secret', kept('--out', 'Signature', ...OPENS), {
  ...{ exit: 1, out: '', err: [HINT('Signature')] },
});
expect('every result of them', kept('--all', '--checks', '--format', 'json', ...OPENS), {
  exit: 1,
});
expect('a shown result of one', kept('--out', 'Signature', ...SHOW, ...OPENS), SHOWN);
expect('a shown result of two', kept('--out', 'Salted', '--show-secret', 'Salted', ...OPENS), {
  ...{ out: SALTED, err: '', shows: ['SALTED'] },
});
const key = kept('--out', 'Key', '--show-secret', 'Key', ...OPENS);
const OTHER = ['--secrets-file', 'other.env'];
expect('the document alone', key, { out: KEY, err: '', shows: ['KEY'] });
expect('a file before the document', [...key, ...OTHER], { out: SPARE, err: '', shows: ['SPARE'] });
expect('the environment before the document', [...key, '--secret-env', 'API_KEY=SPARE_ONE'], {
  ...{ out: SPARE, err: '', shows: ['SPARE'] },
});
expect('a batch with kept secrets', kept(...each(...SHOW, ...OPENS).slice(2)), {
  ...{ out: new RegExp(`one\\.txt: Signature = ${SIGNATURE.slice(0, 60)}`), shows: ['SIGNATURE'] },
});
refused('a wrong password', kept('--password-env', 'SPARE_ONE'), [
  usage('The secrets in the document don’t open with this password.'),
]);
refused('a password in place of a variable', kept('--password-env', PASSWORD), [
  usage(
    'There is no environment variable with the name given to --password-env, which takes a variable’s name and never the password.'
  ),
]);
refused('a password after its variable', kept(...OPENS, PASSWORD), /There is a word too many/);
refused('a document that keeps none', run(...OPENS), [
  usage(
    'The document keeps no secrets, so it has no password. describe shows where each one is kept.'
  ),
]);
for (const [name, said] of [
  ['newer', 'were made by a newer BinEye. Update to open them.'],
  ['damaged', 'are damaged and can’t be read.'],
])
  refused(
    `${name} secrets`,
    ['run', `${name}.bitsmixer.bineye`, ...OPENS],
    [usage(`The secrets in the document ${said}`)]
  );
expect('newer ones without a password', ['run', 'newer.bitsmixer.bineye', '--out', 'Signature'], {
  ...{ exit: 1, out: '' },
  err: [
    NO_VALUE,
    '“API_KEY”: The secrets in the document were made by a newer BinEye. Update to open them.',
  ],
});
expect('describe what the document keeps', ['describe', KEPT], {
  out: /, --password-env NAME:\n.*KEPT\n {2}API_KEY +sheet-1\/key +Text +Signing +in the document\n/,
});
refused('an agent’s server with a password', ['mcp', ...OPENS], /mcp has no option --password-env/);

/** What an agent's server answers to calls of these tools, with the document */
async function agentCalls(...tools) {
  const server = spawn(program, ['mcp', '--allow-read', work], { env, cwd: work });
  const stuck = setTimeout(() => server.kill(), TIMEOUT_MS);
  const send = message => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const client = { protocolVersion: '2025-11-25', capabilities: {} };
  send({
    ...{ id: 1, method: 'initialize' },
    params: { ...client, clientInfo: { name: 'check', version: '1' } },
  });
  send({ method: 'notifications/initialized' });
  for (const [at, name] of tools.entries())
    send({
      ...{ id: at + 2, method: 'tools/call' },
      params: { name, arguments: { document: join(work, DOC) } },
    });
  let told = '';
  for await (const piece of server.stdout.setEncoding('utf8')) {
    told += piece;
    // The end of its input stops what it is at
    if (told.includes(`"id":${tools.length + 1},`)) server.stdin.end();
  }
  clearTimeout(stuck);
  return told;
}

// The secrets kept on this computer: a store in the data folder of the runs, with a master password
const DATA = join(
  work,
  'data',
  ...(process.platform === 'darwin' ? ['Library', 'Application Support'] : []),
  'BinEye'
);
const CHOICES = join(DATA, 'bitsmixer', 'save-destinations.json');
const IDS = { API_KEY: `c0ffee${'1'.padStart(26, '0')}`, SALT: `c0ffee${'2'.padStart(26, '0')}` };
/** What BinEye writes when the user allows a document at this path these secrets */
const allow = (file, ids) => {
  const path = realpathSync.native(join(work, file));
  const owner = `doc-secrets ${process.platform === 'win32' ? path.toLowerCase() : path}`;
  writeFileSync(CHOICES, JSON.stringify({ [owner]: { 'secrets:device': ids.join(' ') } }));
};
mkdirSync(join(DATA, 'bitsmixer'), { recursive: true });
writeFileSync(join(DATA, 'secrets.json'), STORE);
allow(DOC, [IDS.API_KEY]);
const inStore = () =>
  readdirSync(DATA, { recursive: true, withFileTypes: true })
    .filter(one => one.isFile())
    .map(({ parentPath, name }) => `${name} ${readFileSync(join(parentPath, name), 'latin1')}`)
    .sort()
    .join('\n');
const before = inStore();

const MASTER_IS = ['--device-password-env', 'MASTER_PASSWORD'];
const ALLOWED = ['--device-secrets', ...MASTER_IS];
const one = name => ['--device-secret', name];
const own = run('--out', 'Key', '--show-secret', 'Key');
const ownKept = kept('--out', 'Key', '--show-secret', 'Key');
const OURS = { out: DEVICE, err: '', shows: ['DEVICE'] };
const THEIRS = { out: SPARE, err: '', shows: ['SPARE'] };
const KEY_NO_VALUE = '“Key” has no value: API_KEY is a secret and has no value here';
expect('this computer’s, as the document is allowed', [...own, ...ALLOWED], OURS);
expect('one covered', run('--out', 'Key', ...ALLOWED), {
  ...{ exit: 1, out: '', err: [HINT('Key')] },
});
expect('every result of them', run('--all', '--checks', '--format', 'json', ...ALLOWED), {
  exit: 1,
});
expect(
  'this computer’s before the document’s',
  [...ownKept, ...one('API_KEY'), ...MASTER_IS, ...OPENS],
  OURS
);
expect('the file before this computer', [...own, ...ALLOWED, ...OTHER], THEIRS);
expect(
  'the environment before this computer',
  [...own, ...ALLOWED, '--secret-env', 'API_KEY=SPARE_ONE'],
  THEIRS
);
expect('none without an option', own, {
  ...{
    exit: 1,
    out: '',
    err: [KEY_NO_VALUE, `${WAYS} This computer has it: add --device-secrets.`],
  },
});
expect('one that isn’t allowed', run('--out', 'Salted', ...ALLOWED), {
  ...{ exit: 1, out: '' },
  err: /“SALT”: It has no value\. .* Add --device-secret SALT to use it for this run\.\n$/,
});
expect('one that isn’t allowed, named', run('--out', 'Salted', ...ALLOWED, ...one('SALT')), {
  ...{ exit: 1, out: '', err: [HINT('Salted', 'secrets API_KEY and SALT')] },
});
// The same document at another path is another one to BinEye
expect('a copy of the document', [...ownKept, '--device-secrets', ...MASTER_IS], {
  ...{ exit: 1, out: '', err: /Add --device-secret API_KEY to use it for this run\.\n$/ },
});
expect('without the master password', [...own, '--device-secrets'], {
  ...{ exit: 1, out: '' },
  err: [
    KEY_NO_VALUE,
    `${WAYS} The secrets on this computer have a master password. Give it with --device-password-env NAME.`,
  ],
});
refused(
  'a wrong master password',
  [...own, '--device-secrets', '--device-password-env', 'SPARE_ONE'],
  [usage('The secrets on this computer don’t open with this master password.')]
);
refused(
  'a master password in place of a variable',
  [...own, '--device-secrets', '--device-password-env', MASTER],
  [
    usage(
      'There is no environment variable with the name given to --device-password-env, which takes a variable’s name and never the password.'
    ),
  ]
);
refused(
  'a value after the name of one',
  [...own, ...one('API_KEY'), DEVICE],
  /There is a word too many/
);
expect('describe what this computer has', ['describe', DOC], {
  out: /KEPT\n {2}API_KEY .* on this computer\n {2}SALT .* on this computer\n {6}This document isn’t allowed to use the one on this computer: --device-secret SALT /,
});
for (const option of [
  '--device-secrets',
  '--device-secret',
  '--device-password-env',
  '--secrets-env',
])
  refused(
    `an agent’s server with ${option}`,
    ['mcp', option],
    new RegExp(`mcp has no option ${option}`)
  );
const told = await agentCalls('describe_document', 'run_document');
if (!/"id":2,"result".*Signature[^]*"id":3,"result".*Signature/.test(told))
  fail('an agent', `was told ${told}`);
if (/this computer|--device/i.test(told)) fail('an agent', 'was told of this computer’s secrets');
for (const where of tracesIn({ stdout: Buffer.from(told), stderr: Buffer.alloc(0) }).values())
  fail('an agent', `there is ${where}`);
if (inStore() !== before) fail('this computer’s secrets', 'the folder was written to');

// One whose key the system would have to give: nobody is asked, and nothing waits
writeFileSync(
  join(DATA, 'secrets.json'),
  STORE.replace(/"key":\{.*?\}/, '"key":{"by":"system","system":"portal"}')
);
expect('a key of another system', [...own, '--device-secrets'], {
  ...{ exit: 1, out: '' },
  err: /“API_KEY”: It has no value\. .* (The secrets on this computer can’t be|This system has no|No keyring|The Mac’s keychain can’t)[^\n]*\n$/,
});
refused(
  'a master password it doesn’t have',
  [...own, ...ALLOWED],
  [usage('The secrets on this computer have no master password.')]
);
for (const [text, said] of [
  ['{"version":2}', 'were made by a newer BinEye. Update to open them.'],
  [STORE.slice(0, -9), 'are damaged and can’t be read.'],
]) {
  writeFileSync(join(DATA, 'secrets.json'), text);
  refused(
    `a store that ${said}`,
    [...own, ...one('API_KEY')],
    [usage(`The secrets on this computer ${said}`)]
  );
}
rmSync(DATA, { recursive: true });
refused(
  'one that this computer hasn’t',
  [...own, ...one('API_KEY')],
  [usage('This computer has no secret API_KEY.')]
);

// Every variable with a secret’s name. There is none for SALT
expect('all of the environment’s', [...own, '--secrets-env'], {
  out: KEY,
  err: '',
  shows: ['KEY'],
});
expect('the environment’s before the file’s', [...own, '--secrets-env', ...OTHER], {
  ...{ out: KEY, err: '', shows: ['KEY'] },
});
expect('one that the environment hasn’t', run('--out', 'Salted', '--secrets-env'), {
  ...{ exit: 1, out: '', err: /“SALT”: It has no value\. Give it with --secret-env SALT / },
});

// The environments of the document’s variables
const VARIED = 'varied.bitsmixer.bineye';
const varied = (...args) => ['run', VARIED, '--out', 'Filled', ...args];
const place = name => ({ id: `in-${name}`, name, values: { 'v-host': `host of ${name}` } });
put(
  VARIED,
  containerBytes({
    ...{ tool: 'bitsmixer', version: 1, id: 'doc-varied' },
    variables: {
      version: 1,
      groups: [
        {
          ...{ id: 'servers', name: 'Servers', picked: 'in-Local', colour: 'blue' },
          variables: [{ id: 'v-host', name: 'host' }],
          environments: [place('Local'), place('Staging')],
        },
      ],
    },
    sources: [],
    sheets: [
      {
        ...{ id: 'sheet-1', displayName: 'One', zoom: 1, pan: AT },
        nodes: [
          {
            ...op('fill', 'text.template.fill'),
            params: { template: '{{host}}', syntax: 'mustache', slots: '[{"name":"host"}]' },
          },
          view('filled', 'text', 'Filled'),
        ],
        edges: [wire('fill', 'filled')],
      },
    ],
  })
);
expect('the document’s own environment', varied(), { out: 'host of Local', err: '' });
expect('another one', varied('--environment', 'Staging'), { out: 'host of Staging', err: '' });
expect('another one with its group', varied('--environment', 'Servers=Staging'), {
  ...{ out: 'host of Staging', err: '' },
});
refused('one that isn’t there', varied('--environment', 'Stagin'), [
  usage('The document has no environment called “Stagin”. Did you mean “Staging”? It has these:'),
  '  --environment Local',
  '  --environment Staging',
]);

// An environment that names a secret: NOT_HERE, which this computer has, is only in *Staging*
const NAMING = 'naming.bitsmixer.bineye';
const naming = (...args) => ['run', NAMING, '--out', 'Filled', '--show-secret', 'Filled', ...args];
const takes = (name, secret) => ({ id: `in-${name}`, name, values: { 'v-token': { secret } } });
put(
  NAMING,
  containerBytes({
    ...{ tool: 'bitsmixer', version: 1, id: 'doc-naming' },
    variables: {
      version: 1,
      groups: [
        {
          ...{ id: 'servers', name: 'Servers', picked: 'in-Local' },
          variables: [{ id: 'v-token', name: 'token' }],
          environments: [takes('Local', 'API_KEY'), takes('Staging', 'NOT_HERE')],
        },
      ],
    },
    sources: [],
    sheets: [
      {
        ...{ id: 'sheet-1', displayName: 'One', zoom: 1, pan: AT },
        nodes: [
          {
            ...op('fill', 'text.template.fill'),
            params: { template: '{{token}}', syntax: 'mustache', slots: '[{"name":"token"}]' },
          },
          view('filled', 'text', 'Filled'),
        ],
        edges: [wire('fill', 'filled')],
      },
    ],
  })
);
mkdirSync(DATA, { recursive: true });
writeFileSync(join(DATA, 'secrets.json'), STORE);
const STAGING = ['--environment', 'Staging'];
const OF_STAGING = [...STAGING, ...one('NOT_HERE'), ...MASTER_IS];
expect('the secret of the environment in use', naming('--secrets-env'), {
  ...{ out: KEY, err: '', shows: ['KEY'] },
});
expect('the secret of another environment', naming(...OF_STAGING), OURS);
expect('it covered', ['run', NAMING, '--out', 'Filled', ...OF_STAGING], {
  ...{ exit: 1, out: '', err: [HINT('Filled', 'secret NOT_HERE')] },
});
expect('no value for that environment’s', naming('--secrets-env', ...STAGING), {
  ...{
    exit: 1,
    out: '',
    err: /“NOT_HERE”: It has no value\. .* This computer has it: add --device-secret NOT_HERE\.\n$/,
  },
});
expect('describe which environment takes which', ['describe', NAMING], {
  out: /\n {2}API_KEY +Text +Servers: Local +on this computer\n[^]*\n {2}NOT_HERE +Text +Servers: Staging +on this computer\n/,
});
rmSync(DATA, { recursive: true });

// `describe` says what to give
expect('describe', ['describe', DOC], {
  out: /Secrets, given with --secret-env NAME or --secrets-file FILE:\n.*\n {2}API_KEY +sheet-1\/key +Text +Signing\n {2}SALT +sheet-1\/salt +Hex +Signing\n/,
});
expect('describe, in json', ['describe', DOC, '--values', '--format', 'json'], {
  json: ({ secrets }) =>
    secrets.map(({ name, form }) => `${name} ${form}`).join() === 'API_KEY text,SALT hex'
      ? null
      : 'other secrets',
  // The document's own input has it
  shows: ['SIGNATURE'],
});

console.log(failures ? `${failures} not as expected` : 'all as expected');
process.exit(failures ? 1 : 0);
