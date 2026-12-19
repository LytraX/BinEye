/**
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  calculator,
  CONTAINER,
  number,
  wordsDocument,
  wordsEdge,
  wordsMonitor,
  dataSource,
  inputNode,
  utf8,
  viewNode,
  wire,
} from '../headless/test-documents';
import { installHost, type StandIn } from '../headless/test-host';
import { main } from '../headless/main';

const META = JSON.stringify({
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
});

interface Step {
  sent: string;
  /** Lines that come while the engine works on a node's output, by `node:port` */
  during: { port: string; line: string }[];
}

/** A recorded session: what the client sends, and the answers it gets */
function session(name: string) {
  const text = readFileSync(join(__dirname, 'sessions', name), 'utf8')
    .split('{meta}')
    .join(META);
  const steps: Step[] = [];
  const answers: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('→ ')) steps.push({ sent: line.slice(2), during: [] });
    else if (line.startsWith('← ')) answers.push(JSON.parse(line.slice(2)));
    else {
      const during = /^ {2}~ while the engine works on (\S+): (.*)$/.exec(line);
      if (during) steps[steps.length - 1].during.push({ port: during[1], line: during[2] });
    }
  }
  return { steps, answers };
}

// A page each as reference.json and guides.json have them (scripts/docs/reference.ts)
const SHA2_PAGE = {
  address: '/help/en/reference/bitsmixer/ops/hash/sha2',
  title: 'SHA-2',
  id: 'hash.sha2.digest',
  kind: 'op',
  names: ['sha256'],
  line: 'A SHA-2 digest.',
  text: 'SHA-2\n\nA SHA-2 digest.\n',
  sections: [],
};
const GUIDE = {
  address: '/help/en/guides/first-steps',
  title: 'First steps',
  line: 'Where to begin.',
  text: 'Open a file.',
};

const standIn = (): StandIn => ({
  files: { '/work/doc.bineye': CONTAINER },
  folders: ['/work', '/home'],
  manifest: bitsMixerDocument(
    [
      bitsMixerSheet(
        's',
        'Sheet',
        [{ ...inputNode('in', 'src'), name: 'In' }, viewNode('m', 'hex', 'Out')],
        [wire('in', 'm')]
      ),
    ],
    [dataSource('src', 'hello')]
  ),
  values: { 'in:out': utf8('hello') },
  resources: {
    'reference.json': JSON.stringify([SHA2_PAGE]),
    'guides.json': JSON.stringify([GUIDE]),
  },
});

async function replay(name: string) {
  const { steps, answers } = session(name);
  const arrive: Record<string, string[]> = {};
  const log = installHost({
    ...standIn(),
    arrive,
    messages: steps.map(step => step.sent),
    // A step's lines come during its own call, not an earlier one's
    onMessage: message => {
      const step = steps.find(one => one.sent === message);
      for (const { port, line } of step?.during ?? []) (arrive[port] ??= []).push(line);
    },
  });
  const exitCode = await main(['mcp', '--allow-read', '/work']);
  const sent = log.stdout
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as unknown);
  return { exitCode, sent, answers, log };
}

describe.each(['legacy.txt', 'modern.txt'])('the session %s', name => {
  it('gets the answers its specification gives, and nothing else on stdout', async () => {
    const { exitCode, sent, answers, log } = await replay(name);
    expect(exitCode).toBe(0);
    expect(sent).toHaveLength(answers.length);
    sent.forEach((answer, i) => expect(answer).toMatchObject(answers[i] as object));
    // The cancellation was heard while the engine worked, and stopped the call
    expect(log.heard.filter(said => said === 'stop')).toEqual(['stop']);
  });
});

describe('the server', () => {
  it('lets go of every file a call opened, at its end', async () => {
    const { log } = await replay('legacy.txt');
    expect(log.open.size).toBe(0);
  });

  it('gives each text as one JSON line: stdout has nothing else', async () => {
    const { log } = await replay('modern.txt');
    for (const line of log.stdout.split('\n').filter(Boolean))
      expect(() => JSON.parse(line) as unknown).not.toThrow();
    expect(log.stdout.endsWith('\n')).toBe(true);
  });
});

describe('the documents a server keeps', () => {
  const call = (id: number, document: string) =>
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: {
        _meta: JSON.parse(META) as object,
        name: 'run_document',
        arguments: { document },
      },
    });

  async function serve(lines: string[], given: StandIn = standIn(), between?: () => void) {
    let read = 0;
    const log = installHost({
      ...given,
      messages: lines,
      onMessage: () => {
        if (++read === 2) between?.();
      },
    });
    expect(await main(['mcp', '--allow-read', '/work'])).toBe(0);
    // A kept one opens its file again under the id it had
    return new Set(log.commands.filter(({ cmd }) => cmd === 'docOpen').map(({ doc }) => doc)).size;
  }

  it('opens a document once for many calls', async () => {
    expect(await serve([call(1, '/work/doc.bineye'), call(2, '/work/doc.bineye')])).toBe(1);
  });

  it('holds no file between two calls, and finds its own again', async () => {
    const lines = [call(1, '/work/doc.bineye'), call(2, '/work/doc.bineye')];
    const held: number[] = [];
    const log = installHost({
      ...standIn(),
      messages: lines,
      onMessage: () => held.push(log.held.size),
    });
    expect(await main(['mcp', '--allow-read', '/work'])).toBe(0);
    expect(held).toEqual([0, 0]);
    // The values, not how long each call took
    const [first, second] = log.stdout
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as { result: { structuredContent: { outputs: unknown } } });
    expect(second.result.structuredContent.outputs).toEqual(first.result.structuredContent.outputs);
  });

  it('opens it again once its file changed', async () => {
    const stamps = { '/work/doc.bineye': 'a' };
    const lines = [call(1, '/work/doc.bineye'), call(2, '/work/doc.bineye')];
    const opened = await serve(lines, { ...standIn(), stamps }, () => {
      stamps['/work/doc.bineye'] = 'b';
    });
    expect(opened).toBe(2);
  });

  // The stamp is a file's time and size: an edit can keep both
  it('opens it again once what it holds changed, its stamp the same', async () => {
    const given = standIn();
    const manifest = given.manifest as Record<string, unknown>;
    const lines = [call(1, '/work/doc.bineye'), call(2, '/work/doc.bineye')];
    const stamps = { '/work/doc.bineye': 'a' };
    const opened = await serve(lines, { ...given, stamps }, () => {
      manifest.edited = true;
    });
    expect(opened).toBe(2);
  });

  // Closed while open, its file stays open in the engine for the values its entries gave
  it('lets go of the file it finds changed before it forgets the document', async () => {
    const given = standIn();
    const manifest = given.manifest as Record<string, unknown>;
    const log = installHost({
      ...given,
      stamps: { '/work/doc.bineye': 'a' },
      messages: [call(1, '/work/doc.bineye'), call(2, '/work/doc.bineye')],
      onMessage: () => {
        manifest.edited = !manifest.edited;
      },
    });
    expect(await main(['mcp', '--allow-read', '/work'])).toBe(0);
    const first = log.commands.find(({ cmd }) => cmd === 'docOpen')?.doc;
    const steps = log.commands
      .filter(({ cmd, doc }) => doc === first && (cmd === 'docOpen' || cmd === 'docClose'))
      .map(({ cmd, keep }) => (keep ? 'let go' : cmd));
    expect(steps).toEqual(['docOpen', 'let go', 'docOpen', 'let go', 'docClose']);
  });

  it('reads a Words document again once its text changed, its stamp the same', async () => {
    const text = (int: string) =>
      wordsDocument(
        calculator(
          'c',
          'Calc',
          [number('a', int, 8), wordsMonitor('m', 'Out')],
          [wordsEdge('a', 'm')]
        )
      );
    const lines = [call(1, '/work/w.bineye'), call(2, '/work/w.bineye')];
    let read = 0;
    const log = installHost({
      files: { '/work/w.bineye': text('5') },
      stamps: { '/work/w.bineye': 'a' },
      messages: lines,
      onMessage: () => {
        if (++read === 2) log.change('/work/w.bineye', text('6'));
      },
    });
    expect(await main(['mcp', '--allow-read', '/work'])).toBe(0);
    const hexes = log.stdout
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as { result: { structuredContent: { outputs: object[] } } })
      .map(({ result }) =>
        result.structuredContent.outputs.map(output => 'hex' in output && output.hex)
      );
    expect(hexes).toEqual([['05'], ['06']]);
  });

  it('lets go of every file, and goes on serving, when the engine can’t close any', async () => {
    const paths = ['/work/a.bineye', '/work/b.bineye'];
    const given = standIn();
    const files = { ...given.files, ...Object.fromEntries(paths.map(path => [path, CONTAINER])) };
    const held: number[] = [];
    const log = installHost({
      ...given,
      files,
      messages: [call(1, paths[0]), call(2, paths[1]), call(3, paths[0])],
      onMessage: () => held.push(log.held.size),
      failsCommand: ({ cmd }) => cmd === 'docClose',
    });
    expect(await main(['mcp', '--allow-read', '/work'])).toBe(0);
    expect(held).toEqual([0, 0, 0]);
    // And when the server ends
    expect(log.held.size).toBe(0);
    // The one that couldn't be let go of is opened anew
    const opens = log.commands.filter(({ cmd }) => cmd === 'docOpen').map(({ doc }) => doc);
    expect(new Set(opens).size).toBe(3);
  });

  it('keeps a few: the one used longest ago is let go', async () => {
    const paths = ['a', 'b', 'c', 'd', 'e'].map(name => `/work/${name}.bineye`);
    const given = standIn();
    const files = { ...given.files, ...Object.fromEntries(paths.map(path => [path, CONTAINER])) };
    // e lets a go; b is still kept
    const lines = [...paths, '/work/b.bineye', '/work/a.bineye'].map((path, i) => call(i, path));
    expect(await serve(lines, { ...given, files })).toBe(6);
  });
});

describe('a name the document doesn’t have', () => {
  it('is answered with the names as the tools take them, not as the command line does', async () => {
    const request = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        _meta: JSON.parse(META) as object,
        name: 'read_value',
        arguments: { document: '/work/doc.bineye', output: 'Outt' },
      },
    };
    const log = installHost({ ...standIn(), messages: [JSON.stringify(request)] });
    await main(['mcp', '--allow-read', '/work']);
    const { result } = JSON.parse(log.stdout) as {
      result: { structuredContent: { error: { key: string; text: string } } };
    };
    const { key, text } = result.structuredContent.error;
    expect(key).toBe('cli.names.noOutput');
    expect(text).toContain('The nearest nodes: s/m (Out)');
    expect(text).not.toContain('--out');
  });
});

/** One tool call on a server that reads /work: its result's structured content */
async function ask(name: string, args: object, more: Partial<StandIn> = {}) {
  const request = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { _meta: JSON.parse(META) as object, name, arguments: args },
  };
  const log = installHost({ ...standIn(), ...more, messages: [JSON.stringify(request)] });
  await main(['mcp', '--allow-read', '/work']);
  const { result } = JSON.parse(log.stdout) as {
    result: { structuredContent: { error?: { key: string; text: string } } };
  };
  return result.structuredContent;
}

describe('an op the server doesn’t have', () => {
  it('names the nearest ids, and says nothing of them when there are none', async () => {
    const near = await ask('describe_op', { id: 'hash.sha2.digets' });
    expect(near.error?.text).toContain('The nearest: hash.sha2.digest, ');
    const none = await ask('describe_op', { id: 'zzzzzzzzzzzzzzzzzzzzzzzz' });
    expect(none.error?.text).toBe(
      'No op and no kind of node has the id “zzzzzzzzzzzzzzzzzzzzzzzz”.'
    );
  });
});

describe('an op’s page', () => {
  it('has each port’s, parameter’s and choice’s id beside its name', async () => {
    const page = {
      ...SHA2_PAGE,
      sections: [
        { title: 'Inputs', fields: [{ name: 'Data', type: 'bytes', text: '', key: { id: 'in' } }] },
        {
          title: 'Parameters',
          fields: [
            {
              name: 'Variant',
              type: 'choice',
              text: '',
              values: ['SHA-256', 'SHA-512'],
              key: { id: 'variant', values: ['sha256', 'sha512'] },
            },
          ],
        },
        { title: 'Examples', text: 'abc' },
      ],
    };
    const found = (await ask(
      'describe_op',
      { id: 'hash.sha2.digest' },
      { resources: { 'reference.json': JSON.stringify([page]) } }
    )) as { sections?: unknown };
    expect(found.sections).toEqual([
      { title: 'Inputs', fields: [{ id: 'in', name: 'Data', type: 'bytes', text: '' }] },
      {
        title: 'Parameters',
        fields: [
          {
            id: 'variant',
            name: 'Variant',
            type: 'choice',
            text: '',
            values: [
              { id: 'sha256', name: 'SHA-256' },
              { id: 'sha512', name: 'SHA-512' },
            ],
          },
        ],
      },
      { title: 'Examples', text: 'abc' },
    ]);
  });
});

describe('a path', () => {
  it('is refused unless it is whole: the server has no folder of its own to start from', async () => {
    for (const args of [
      { document: 'doc.bineye' },
      { document: '/work/doc.bineye', inputs: [{ name: 'In', file: 'in.bin' }] },
      { document: '/work/doc.bineye', into: [{ output: 'Out', file: 'out.bin' }] },
    ])
      expect((await ask('run_document', args)).error?.key).toBe('mcp.path.relative');
  });

  it('is refused by its folder as given, never by where it leads outside', async () => {
    const document = '/outside/Link/doc.bineye';
    const nowhere = await ask('run_document', { document });
    const there = await ask(
      'run_document',
      { document },
      {
        leadsTo: { [document]: '/secret/real.bineye' },
      }
    );
    expect(there).toEqual(nowhere);
    expect(there.error?.key).toBe('cli.file.outside');
    expect(there.error?.text).toContain('the folder /outside/Link.');
    expect(JSON.stringify(there)).not.toContain('secret');
  });
});
