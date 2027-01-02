// Run the guides' command blocks against a built bineye-cli. Only the workflow's shell step
// runs here. Usage: node scripts/cli/check-guides.mjs --program PATH --work NEW_FOLDER
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { REPO } from '../utils/repo.mjs';
import { containerBytes } from './container.mjs';

const { values } = parseArgs({
  options: { program: { type: 'string' }, work: { type: 'string' } },
});
if (!values.program || !values.work) throw new Error('--program and --work are needed');
const program = resolve(values.program);
mkdirSync(values.work);
const work = realpathSync(values.work);
const data = join(work, 'data');
mkdirSync(data);
const env = {
  ...process.env,
  PATH: `${dirname(program)}${delimiter}${process.env.PATH ?? ''}`,
  APPDATA: data,
  LOCALAPPDATA: data,
  XDG_DATA_HOME: data,
  HOME: data,
  TMP: work,
  TEMP: work,
  TMPDIR: work,
  BASH_ENV: '',
};
const bash =
  process.platform === 'win32'
    ? resolve(
        execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
        '../../../bin/bash.exe'
      )
    : 'bash';
const base64 = 'base64.bitsmixer.bineye';
const verdict = 'verdict.bitsmixer.bineye';
const read = file => readFileSync(join(REPO, file), 'utf8');
const put = (file, bytes) => writeFileSync(join(work, file), bytes);
const WEBHOOK = 'src-app/features/examples/library/webhook-signature/document.json';
const MESSAGE = '{"event":"order.paid","order":4711,"amount":"25.00"}';
const fromRepo = JSON.parse(read('src-app/features/examples/library/base64-to-json/document.json'));
const { loadSite } = await importRepo('scripts/docs/site.ts');
const { guideTexts } = await importRepo('scripts/docs/reference.ts');
const { pages, documents } = await loadSite();
const fromDocs = documents['bitsmixer/monitor.check#verdict'];
const failingDocument = containerBytes(fromDocs);
put(base64, containerBytes(fromRepo));
put(verdict, failingDocument);

/** Take each named fence once, so adding a command or result requires checking it here. */
function guide(name, folder = 'app') {
  const file = `docs/en/guides/${folder}/${name}.mdx`;
  const fences = [...read(file).matchAll(/^```([^\r\n]*)\r?\n([\s\S]*?)^```\s*$/gm)];
  const blocks = new Map();
  for (const [, info, body] of fences) {
    const [, id] = info.split(' ');
    assert(id && !blocks.has(id), `${file}: fence needs a unique check name`);
    blocks.set(id, normalized(body));
  }
  return {
    take(id) {
      assert(blocks.has(id), `${file}: missing ${id} block`);
      const body = blocks.get(id);
      blocks.delete(id);
      return body;
    },
    done() {
      assert.equal(blocks.size, 0, `${file}: unchecked blocks ${[...blocks.keys()].join(', ')}`);
      console.log(`ok ${file}`);
    },
  };
}

function normalized(stdout) {
  return stdout.replaceAll('\r\n', '\n').replace(/\n$/, '');
}

function run(command, status = 0) {
  const result = spawnSync(bash, ['--noprofile', '--norc', '-c', command], {
    cwd: work,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${command}: ${result.stderr}`);
  return { stdout: normalized(result.stdout), stderr: normalized(result.stderr) };
}

function output(label, actual, stdout = '', stderr = '') {
  assert.equal(actual.stdout, stdout, `${label} stdout`);
  assert.equal(actual.stderr, stderr, `${label} stderr`);
}

const first = guide('run-a-document');
output('describe', run(first.take('describe')), first.take('describe-output'));
output('text', run(first.take('text')), first.take('text-output'));
const json = run(first.take('json'));
const result = JSON.parse(json.stdout);
assert(Number.isFinite(result.ms) && result.ms >= 0, 'run reports time in milliseconds');
output(
  'JSON',
  { ...json, stdout: json.stdout.replace(/("ms": )\d+(?:\.\d+)?/, '$1"<milliseconds>"') },
  first.take('json-output')
);
const write = run(first.take('write'));
output(
  'write',
  { ...write, stderr: write.stderr.replace(join(work, 'note.txt'), '<folder>/note.txt') },
  '',
  first.take('stderr')
);
assert.deepEqual(readFileSync(join(work, 'note.txt')), Buffer.from('hello'));
first.done();

put('webhook.bitsmixer.bineye', containerBytes(JSON.parse(read(WEBHOOK))));
put('.env', 'WEBHOOK_KEY=blue-kettle-42\n');
const secrets = guide('secrets', 'bitsmixer');
const passes = secrets.take('secret-checks-output');
output('secrets', run(secrets.take('secret-checks')), '', passes);
const covered = secrets.take('covered-result');
output('a covered result', run(covered, 1), '', secrets.take('covered-result-output'));
const show = `${covered} --show-secret "Signature of the message"`;
const signature = key => createHmac('sha256', key).update(MESSAGE).digest('hex');
assert.equal(run(show).stdout, signature('blue-kettle-42'));
// The same document, with the key in it
const KEPT = {
  version: 1,
  key: {
    ...{ derivation: 'argon2id', memory: 65536, passes: 3, lanes: 4 },
    salt: 'GT3r3/F22/WDKSSZfNp3TQ==',
    check: 'I4zRvgCr9aDxfZpAF4ej2Q==',
  },
  names: ['WEBHOOK_KEY'],
  nonce: 'gjx34+RDnHrFTOp6',
  values:
    'dCqAmjHkx8pr1BhsC8wLaZkqJHMTEyffvC+T3bPGKoaeflrIaqH7/0/xgoiBSHR3NivRBMmT6HmR//Yl5z4eEuFlwcvPkmvDm6TqIUxNEUjekKHnHVWL99nFbkFuIaGzOPdJf8w+633Q1vu4K+W2hwYgQwE/fgOiREhphJoXlQajmpv5vA669YsiAfp2MWnOH0xPskJtFbbHvtiVobrsOnjMGXtAII9GGM2I1+9Ujd5Etbl61H/zV6yxc6mYGYbznEEkJzfPin0ODZdKm7JtYspBV15+U1aAbJw9FZrBNoHhom20Cef/t4ILJ3QuPs2nw1uudtWZpgSpEL2d5DPhxghX2YYRz4MtY2YCu6XQp80=',
};
put('kept.bitsmixer.bineye', containerBytes({ ...JSON.parse(read(WEBHOOK)), secrets: KEPT }));
const opened = secrets.take('document-password').replace('webhook.', 'kept.');
output('a password', run(`DOC_PASSWORD='a long password' ${opened}`), '', passes);
output(
  'a pipeline',
  run(`WEBHOOK_KEY=blue-kettle-42 ${secrets.take('pipeline-secrets')}`),
  '',
  passes
);
// The same key as the desktop app keeps it, with a master password, and the document allowed to use it
const STORE = [
  '{"version":1,"id":"2f2fdb15e4ec11d923297b4c637408e0","key":{"by":"password","derivation":"argon2id","memory":65536,"passes":3,"lanes":4,"salt":"e0PfnEYChMyNfwSia3Hh3A=="},',
  '"secrets":[{"id":"c0ffee00000000000000000000000001","name":"WEBHOOK_KEY","changed":1798740000000}],',
  '"nonce":"hVYTlf4wMgBlDjcd",',
  '"values":"fB1W5/Sw03WogY41QyPeuhSEN7j236U0Iwwr1v4/MQy3FeE8q5sOLxVD7v8yxATrkC/D97vRhijhTZZat4hBdWj0yfzoif3ofbwPZJEjfg=="}',
].join('');
const kept = join(
  ...[data, ...(process.platform === 'darwin' ? ['Library', 'Application Support'] : [])],
  'BinEye'
);
mkdirSync(join(kept, 'bitsmixer'), { recursive: true });
writeFileSync(join(kept, 'secrets.json'), STORE);
const at = realpathSync.native(join(work, 'webhook.bitsmixer.bineye'));
const owner = `${JSON.parse(read(WEBHOOK)).id} ${process.platform === 'win32' ? at.toLowerCase() : at}`;
writeFileSync(
  join(kept, 'bitsmixer', 'save-destinations.json'),
  JSON.stringify({ [owner]: { 'secrets:device': 'c0ffee00000000000000000000000001' } })
);
output(
  'this computer’s secrets',
  run(
    `MASTER_PASSWORD='a master password' ${secrets.take('device-secrets')} --device-password-env MASTER_PASSWORD`
  ),
  '',
  passes
);
// Each name of the guide's own file, in the place of the example's
put('.env', secrets.take('env-file'));
for (const [name, value] of [
  ['API_KEY', 'blue-kettle-42'],
  ['SIGNING_KEY', 'two words'],
]) {
  put(
    'named.bitsmixer.bineye',
    containerBytes(JSON.parse(read(WEBHOOK).replaceAll('WEBHOOK_KEY', name)))
  );
  assert.equal(run(show.replace('webhook.', 'named.')).stdout, signature(value), name);
}
secrets.done();

const batches = guide('batches-and-build-checks');
const check = batches.take('failing-check');
const failed = batches.take('failed-check-output');
const passed = batches.take('stderr-after-save');
output('failing Check', run(check, 1), '', failed);
const workflow = parseYaml(batches.take('workflow'));
const step = workflow.jobs.check.steps.find(item => item.run).run;
output('failing workflow step', run(step, 1), '', failed);
const [secretStep] = parseYaml(batches.take('secret-step'));
assert.deepEqual(Object.keys(secretStep.env), ['WEBHOOK_KEY']);
output('step with a secret', run(`WEBHOOK_KEY=blue-kettle-42 ${secretStep.run}`), '', passed);

// The Check's example starts with lowercase text. Save it with the passing value from the guide.
fromDocs.sources.find(source => source.value === 'hello world').value = 'Hello world';
put(verdict, containerBytes(fromDocs));
put('second.bitsmixer.bineye', containerBytes(fromDocs));
output('passing Check', run(check), '', passed);
output('passing workflow step', run(step), '', passed);
put('check-documents.sh', batches.take('check-documents'));
const script = batches.take('call-script');
output(
  'check-documents.sh',
  run(script),
  batches.take('script-stdout'),
  batches.take('script-stderr')
);
put('second.bitsmixer.bineye', failingDocument);
output(
  'check-documents.sh with failure',
  run(script, 1),
  `${verdict}\nsecond.bitsmixer.bineye`,
  `${passed}\n${failed}`
);
mkdirSync(join(work, 'packets'));
put('packets/one.b64', 'eyJub3RlIjoiYUdWc2JHOD0ifQ==');
put('packets/two.b64', 'eyJub3RlIjoiZDI5eWJHUT0ifQ==');
output('batch', run(batches.take('batch')), batches.take('batch-output'));
batches.done();

const agents = guide('let-an-agent-use-bineye');
const setup = JSON.parse(agents.take('client-setup')).mcpServers.bineye;
assert.equal(setup.command, '/opt/bineye/bineye-cli', 'The sample program path maps to --program');
const command = agents.take('claude-setup');
// Capture the registration arguments without touching the user's client configuration.
const registration = run(`claude() { printf '%s\\n' "$@"; }\n${command}`);
assert.deepEqual(registration.stdout.split('\n'), [
  'mcp',
  'add',
  '--scope',
  'user',
  'bineye',
  '--',
  setup.command,
  ...setup.args,
]);
assert.equal(registration.stderr, '');
const folder = join(work, 'sheets');
mkdirSync(folder);
put('sheets/base64.bitsmixer.bineye', containerBytes(fromRepo));
const server = spawn(
  program,
  setup.args.map(arg => (arg === '/work/sheets' ? folder : arg)),
  {
    cwd: work,
    env,
    signal: AbortSignal.timeout(60_000),
  }
);
const exited = once(server, 'exit');
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
let stderr = '';
server.stderr.setEncoding('utf8').on('data', chunk => {
  stderr += chunk;
});
let id = 0;
async function request(method, params) {
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`);
  const { value } = await lines.next();
  assert(value, `no response to ${method}: ${stderr}`);
  const reply = JSON.parse(value);
  assert.equal(reply.id, id);
  assert(!reply.error, JSON.stringify(reply.error));
  return reply.result;
}
const call = (name, args) => request('tools/call', { name, arguments: args });
try {
  await request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'Guide check', version: '1' },
  });
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const allowed = await call('describe_document', { document: join(folder, base64) });
  assert(!allowed.isError && allowed.structuredContent.inputs.length === 1);
  const refused = await call('describe_document', { document: join(work, base64) });
  assert(refused.isError);
  const refusal = refused.structuredContent.error.text
    .replace(join(work, base64), `<folder>/${base64}`)
    .replaceAll(work, '<folder>');
  assert.equal(refusal, agents.take('refusal'));

  const names = ['run-a-document', 'batches-and-build-checks', 'let-an-agent-use-bineye'];
  const list = (await call('read_guide', {})).structuredContent.guides;
  const expected = new Map(guideTexts(pages).map(page => [page.address, page]));
  for (const name of names) {
    const guide = `guides/app/${name}`;
    const page = expected.get(`/help/en/${guide}`);
    assert.deepEqual(
      list.find(item => item.guide === guide),
      {
        guide,
        title: page.title,
        line: page.line,
      }
    );
    const reply = await call('read_guide', { guide });
    assert.deepEqual(reply.structuredContent, {
      version: 1,
      guide,
      title: page.title,
      text: page.text,
    });
    console.log(`ok read_guide ${guide}`);
  }
} finally {
  server.stdin.end();
  const [code] = await exited;
  assert.equal(code, 0, stderr);
}
agents.done();
