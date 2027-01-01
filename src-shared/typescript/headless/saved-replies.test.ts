/**
 * @jest-environment node
 */
import { callTool } from '../mcp/test-calls';
import { replyPartId } from '../tools/bitsmixer/projection/hidden-ids';
import { newRequest } from '../tools/bitsmixer/projection/request';
import { BODY, HEAD, reply, step, stored } from '../tools/bitsmixer/stored-reply-test-utils';
import type { Description } from './commands/describe';
import type { RunError } from './output';
import { installHost, type StandInLog } from './test-host';
import {
  bitsMixerDocument,
  bitsMixerSheet,
  dataSource,
  inputNode,
  CONTAINER,
  runDocument,
  runProgram,
  utf8,
  viewNode,
} from './test-documents';
import { HostURL } from './url';

const SAVED = 'tools.bitsmixer.nodes.request.saved';

const request = (id: string, source?: string) => ({
  ...{ id, type: 'request.http', kindVersion: 1, x: 0, y: 0, name: 'Items' },
  ...{ source, request: { ...newRequest(), address: 'https://api.example.com/items' } },
});
// The program's texts are made by its host
installHost({});
// As in the program, whose engine has none of its own
globalThis.URL = HostURL as unknown as typeof URL;
const made = stored(reply());

/** A Request, and a view of one of its outputs */
function given(source: object | null, port = 'out', more: object[] = [], sources: object[] = []) {
  const edge = { from: { node: 'req', port }, to: { node: 'view', port: 'in' } };
  const nodes = [request('req', 'reply-1'), viewNode('view', 'text', 'Out'), ...more];
  return {
    manifest: bitsMixerDocument(
      [bitsMixerSheet('sheet-1', 'Main', nodes, [edge])],
      [...(source ? [source] : []), ...sources]
    ),
    entryBytes: { [made.ref.entry]: made.entry },
    otherValues: utf8('a value'),
  };
}

/** What the engine was given of the document's nodes */
const loaded = ({ commands }: StandInLog): Record<string, { value?: unknown }> => {
  const { graph } = commands.find(({ cmd }) => cmd === 'load') as {
    graph: { nodes: Record<string, { value?: unknown }> };
  };
  return graph.nodes;
};

it('a saved reply is the value of its Request, and nothing is sent for it', async () => {
  const { result, log, exitCode } = await runDocument(given(made.ref));
  expect([result.ok, exitCode]).toEqual([true, 0]);
  const entry = { doc: expect.any(String) as string, name: made.ref.entry, mask: null };
  const nodes = loaded(log);
  expect(nodes.req.value).toEqual({
    entry,
    patch: [{ at: BODY.length, delete: HEAD.length, hex: '' }],
  });
  expect(nodes[replyPartId('req', 'status')].value).toEqual({ text: '200', valueType: 'number' });
  expect(Object.keys(nodes)).not.toContain(replyPartId('req', 'raw'));
});

it.each([
  ['it isn’t in the document', null, 'missing'],
  ['a newer BinEye wrote it', { ...made.ref, reply: { version: 2 } }, 'newer'],
  ['it doesn’t fit its bytes', { ...made.ref, size: 3 }, 'damaged'],
  ['its source has none', { ...made.ref, reply: undefined }, 'none'],
  ['its source is typed text', dataSource('reply-1', 'text'), 'none'],
])('a reply gives nothing, and says so: %s', async (_, source, why) => {
  const { result } = await runDocument(given(source));
  const [out] = Object.values(result.outputs) as { error?: RunError }[];
  expect(out.error).toMatchObject({ key: `${SAVED}.${why}`, node: 'req' });
  expect(out.error?.text).not.toContain('tools.');
});

it('what wasn’t saved of it says so, and the rest is there', async () => {
  const headers = [{ name: 'Set-Cookie', value: 'sid=1', isCovered: true as const }];
  const cookies = stored(reply({ headers, redirects: [step({ headers })] }), [], BODY, {
    key: '1:a',
    hadCookies: true,
  });
  const bytes = { entryBytes: { [cookies.ref.entry]: cookies.entry } };
  for (const port of ['raw', 'replyCookies', 'redirects']) {
    const { result } = await runDocument({ ...given(cookies.ref, port), ...bytes });
    const [out] = Object.values(result.outputs) as { error?: RunError }[];
    expect(out.error).toMatchObject({ key: `${SAVED}.part`, node: 'req' });
  }
  const { result } = await runDocument({
    ...given(cookies.ref, 'replyHeaders'),
    ...bytes,
    otherValues: utf8('{}'),
  });
  expect(result.ok).toBe(true);
});

it('two Requests and an Input that name one source each have its bytes', async () => {
  const wires = [
    { from: { node: 'req2', port: 'out' }, to: { node: 'view2', port: 'in' } },
    { from: { node: 'in', port: 'out' }, to: { node: 'view3', port: 'in' } },
  ];
  const document = given(made.ref, 'out', [
    request('req2', 'reply-1'),
    inputNode('in', 'reply-1'),
    viewNode('view2', 'text', 'Out2'),
    viewNode('view3', 'text', 'Out3'),
  ]);
  document.manifest.sheets[0].edges.push(...wires);
  const { result, log } = await runDocument(document);
  expect(result.ok).toBe(true);
  const nodes = loaded(log);
  expect(nodes.req2.value).toEqual(nodes.req.value);
  expect(nodes.in.value).toEqual({
    entry: { doc: expect.any(String) as string, name: made.ref.entry, mask: null },
  });
});

it('a damaged body is told of', async () => {
  const damaged = Uint8Array.from(made.entry);
  damaged[0] ^= 1;
  const { result } = await runDocument({
    ...given(made.ref),
    marks: { [made.ref.entry]: [made.entry.length, 1] },
  });
  expect(result.warnings).toMatchObject([
    { id: 'req', key: 'tools.bitsmixer.status.damagedValue' },
  ]);
});

it('describe lists what it has, and an agent can read it', async () => {
  const { stdout } = await runProgram(given(made.ref), [
    ...['describe', '/work/doc.bineye', '--format', 'json'],
  ]);
  const { outputs } = JSON.parse(stdout) as Description;
  const ports = outputs.flatMap(({ id, port }) => (id === 'req' ? [port] : []));
  expect(ports).toEqual(['out', 'status', 'replyHeaders', 'replyCookies', 'reply', 'raw']);
  const without = await runProgram(given(null), [
    ...['describe', '/work/doc.bineye', '--format', 'json'],
  ]);
  const none = JSON.parse(without.stdout) as Description;
  expect(none.outputs.filter(({ id }) => id === 'req')).toEqual([]);
  const { reply: read } = await callTool<{ value?: unknown }>(
    'read_value',
    { document: '/work/doc.bineye', output: 'sheet-1/req.out' },
    { files: { '/work/doc.bineye': CONTAINER }, ...given(made.ref) }
  );
  expect(read.error).toBeUndefined();
});
