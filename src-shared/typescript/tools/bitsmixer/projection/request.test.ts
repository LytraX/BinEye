import { createManifest, parseManifest, serializeManifest } from '../../../format/bitsmixer';
import { sheetFromDoc, sheetToDoc } from '../edit/manifest-glue';
import { portRules } from './ports';
import { graphProjection } from './graph';
import {
  builtRequest,
  isPlainAddress,
  requestLack,
  withScheme,
  type RequestWires,
} from './request-build';
import { changedRequest, newRequest, requestNames, type RequestFields } from './request';
import type { ReplyValues } from './request-graph';
import { specOf } from '../ops';
import type { BmEdge, BmUiNode, RequestNode } from './sheet';

const request = (fields: Partial<RequestFields> = {}): RequestNode => ({
  id: 'r',
  kind: 'request.http',
  x: 0,
  y: 0,
  ...newRequest(),
  ...fields,
});
const wire = (port: string, node = 'a'): BmEdge => ({
  from: { node, port: 'out' },
  to: { node: 'r', port },
});
const { body, signIn } = newRequest();

describe('a Request’s {{name}}', () => {
  const node = request({
    method: 'POST',
    address: 'https://a.example/{{id}}?q={{q}}&x={{ no }',
    parked: [{ at: 0, text: 'p={{parked}}' }],
    signIn: { ...signIn, kind: 'bearer', token: '{{TOKEN}}', password: '{{unused}}' },
    headers: [{ name: 'X-{{h}}', value: '{{h}}', off: true }],
    body: { ...body, kind: 'text', text: '{"a":{"b":{{n}}}}' },
  });

  it('are its ports, each once, those of the chosen kinds only', () => {
    expect(requestNames(node)).toEqual(['id', 'q', 'parked', 'TOKEN', 'h', 'n']);
    const ins = portRules(specOf)
      .portsOf(node)
      .filter(p => p.direction === 'in');
    expect(ins.map(p => p.id)).toEqual([
      'address',
      'slot:id',
      'slot:q',
      'slot:parked',
      'slot:TOKEN',
      'slot:h',
      'slot:n',
      'parameters',
      'headers',
      'cookies',
      'fields',
      'body',
    ]);
  });

  it('keep their wires through an edit, and one that is gone takes its own along', () => {
    const edges = [wire('slot:id'), wire('slot:q'), wire('body')];
    const renamed = changedRequest(node, { address: 'https://a.example/{{item}}?q={{q}}' }, edges);
    expect(renamed.edges.map(e => e.to.port)).toEqual(['slot:item', 'slot:q', 'body']);
    expect(renamed.removed).toBe(0);
    const gone = changedRequest(node, { address: 'https://a.example/?q={{q}}' }, edges);
    expect(gone.removed).toBe(1);
    expect(gone.edges.map(e => e.to.port)).toEqual(['slot:q', 'body']);
    // Nothing of the wires changes: the same ones stay
    expect(changedRequest(node, { method: 'PUT' }, edges).edges).toBe(edges);
  });

  it('say what is still missing, but not for a row that is switched off', () => {
    const wires = (ports: string[]) => ({
      has: (port: string) => ports.includes(port),
      isWired: (port: string) => ports.includes(port),
    });
    expect(requestLack(request(), wires([]))).toEqual({ kind: 'address' });
    expect(requestLack(node, wires(['slot:id']))).toEqual({ kind: 'slot', name: 'q' });
    expect(requestLack(node, wires(['slot:id', 'slot:q', 'slot:TOKEN', 'slot:n']))).toBeNull();
    const bytes = request({ address: 'https://a.example/', body: { ...body, kind: 'bytes' } });
    expect(requestLack(bytes, wires([]))).toEqual({ kind: 'body' });
  });
});

describe('what a Request sends', () => {
  const nothing: RequestWires = {
    has: () => true,
    isWired: () => false,
    body: null,
    rows: {},
  };
  const sent = (name: string) => ({ node: `r~sent~slot~${name}`, port: 'out' });

  it('writes each value as its place wants it', () => {
    const built = builtRequest(
      request({
        method: 'POST',
        address: 'https://{{server}}/café au lait/{{id}}?q={{q}}#part',
        signIn: { ...signIn, kind: 'basic', user: 'me', password: '{{pw}}' },
        headers: [
          { name: 'X-A', value: 'a {{h}}' },
          { name: 'X-Off', value: '1', off: true },
          { name: '', value: 'no name yet' },
        ],
        body: { ...body, kind: 'text', text: '{"s":"\\"{{s}}","n":{{n}}}' },
      }),
      nothing
    );
    expect(built.address).toEqual([
      { text: 'https://' },
      sent('server'),
      { text: '/caf%C3%A9%20au%20lait/' },
      { as: 'percent', of: [sent('id')] },
      { text: '?q=' },
      { as: 'percent', of: [sent('q')] },
    ]);
    expect(built.headers).toEqual([
      {
        name: 'Authorization',
        value: [
          { text: 'Basic ' },
          { as: 'base64', of: [{ text: 'me' }, { text: ':' }, sent('pw')] },
        ],
      },
      { name: 'Content-Type', value: [{ text: 'application/json' }] },
      { name: 'X-A', value: [{ text: 'a ' }, sent('h')] },
    ]);
    expect(built.body).toEqual([
      { text: '{"s":"\\"' },
      { as: 'json', of: [sent('s')] },
      { text: '","n":' },
      sent('n'),
      { text: '}' },
    ]);
  });

  it('leaves a header to the user who writes it, and joins what is wired in', () => {
    const built = builtRequest(
      request({
        method: 'POST',
        address: 'https://bücher.example/?a=1',
        signIn: { ...signIn, kind: 'bearer', token: 't' },
        headers: [{ name: 'authorization', value: 'mine' }],
        body: { ...body, kind: 'form', form: [{ name: 'a b', value: '1' }] },
      }),
      {
        ...nothing,
        rows: { parameters: [['p', 'x y']], headers: [['X-Wired', '2']], fields: [['f', '3']] },
      }
    );
    expect(built.address).toEqual([{ text: 'https://xn--bcher-kva.example/?a=1&p=x%20y' }]);
    expect(built.headers.map(({ name }) => name)).toEqual([
      'Content-Type',
      'authorization',
      'X-Wired',
    ]);
    expect(built.body).toEqual([
      { as: 'form', of: [{ text: 'a b' }] },
      { text: '=' },
      { as: 'form', of: [{ text: '1' }] },
      { text: '&' },
      { as: 'form', of: [{ text: 'f' }] },
      { text: '=' },
      { as: 'form', of: [{ text: '3' }] },
    ]);
  });

  it('takes the start of an address from values as it is, and encodes those after it', () => {
    const address = (text: string) => builtRequest(request({ address: text }), nothing).address;
    expect(address('{{scheme}}://{{server}}/login/{{id}}')).toEqual([
      sent('scheme'),
      { text: '://' },
      sent('server'),
      { text: '/login/' },
      { as: 'percent', of: [sent('id')] },
    ]);
    expect(address('localhost:{{port}}/a')).toEqual([
      { text: 'http://localhost:' },
      sent('port'),
      { text: '/a' },
    ]);
  });

  it('reads an address without a scheme as a browser does', () => {
    expect(withScheme(' example.com/a ')).toBe('https://example.com/a');
    expect(withScheme('localhost:8080')).toBe('http://localhost:8080');
    expect(withScheme('example.com:{{port}}/a')).toBe('https://example.com:{{port}}/a');
    for (const text of ['http://a.example', '{{server}}/a', 'items', 'mailto:a@b.example', ''])
      expect(withScheme(text)).toBe(text);
  });
});

const reply = {
  body: { hex: '7b7d' },
  status: 200,
  headers: '{}',
  reply: '{}',
  cookies: { hex: '613d31', valueType: 'text' as const },
  raw: { hex: '48' },
  covered: ['cookies', 'raw'] as const,
};

describe('the Cookies input', () => {
  const nodes: BmUiNode[] = [request(), { ...request(), id: 'next' }];
  const edges: BmEdge[] = [
    { from: { node: 'r', port: 'replyCookies' }, to: { node: 'next', port: 'cookies' } },
  ];
  const next = (fields: Partial<RequestFields>) => ({ ...request(fields), id: 'next' });
  const wired = { has: () => true, isWired: (port: string) => port === 'cookies', body: null };
  const cookie = (fields: Partial<RequestFields>, more: Partial<RequestWires> = {}) =>
    builtRequest(next(fields), { ...wired, rows: {}, ...more }).headers;
  const own = { headers: [{ name: 'cookie', value: 'theme=light; lang={{lang}}' }] };
  const typed = [{ text: 'theme=light; lang=' }, { node: 'next~sent~slot~lang', port: 'out' }];

  it('is the header, behind what is typed in a row of that name', () => {
    expect(cookie({})).toEqual([
      { name: 'Cookie', value: [{ node: 'next~sent~cookies', port: 'out' }] },
    ]);
    expect(cookie({}, { hasNoCookies: true })).toEqual([]);
    expect(cookie(own)).toEqual([
      { name: 'cookie', value: [...typed, { node: 'next~sent~cookies~others', port: 'out' }] },
    ]);
    expect(cookie(own, { hasNoCookies: true })).toEqual([{ name: 'cookie', value: typed }]);
  });

  it('takes a record of names and values, where the row wins too', () => {
    const rows = {
      cookies: [
        ['theme', 'dark'],
        ['sid', '1'],
      ] as const,
    };
    expect(cookie({}, { rows })[0].value).toEqual([{ text: 'theme=dark; sid=1' }]);
    expect(cookie(own, { rows })[0].value).toEqual([...typed, { text: '; sid=1' }]);
  });

  it('leaves out of a wired text what the row has', () => {
    const { projectGraph } = graphProjection(specOf);
    const sheet = { nodes: [nodes[0], next(own)], edges };
    const made = projectGraph(sheet, () => null, { replyOf: () => reply });
    expect(made.nodes['next~sent~cookies~others']).toMatchObject({
      op: 'text.regex.replace',
      params: { pattern: '; *(?:theme|lang) *=[^;]*|; *$', with: '' },
    });
    const plain = projectGraph({ nodes, edges }, () => null, { replyOf: () => reply });
    expect(plain.nodes['next~sent~cookies']).toBeDefined();
    expect(plain.nodes['next~sent~cookies~others']).toBeUndefined();
  });
});

describe('a reply on the sheet', () => {
  const { projectGraph } = graphProjection(specOf);
  const nodes: BmUiNode[] = [
    request({ address: 'https://a.example/{{id}}' }),
    { id: 'a', kind: 'input.number', x: 0, y: 0, text: '7', bits: 8, signed: false },
    { id: 'j', kind: 'op', op: 'parse.json.parse', x: 0, y: 0, params: {} },
    { id: 'v', kind: 'monitor.hex', x: 0, y: 0, width: 300, height: 200 },
  ];
  const edges: BmEdge[] = [
    wire('slot:id'),
    { from: { node: 'r', port: 'out' }, to: { node: 'j', port: 'in' } },
    { from: { node: 'r', port: 'status' }, to: { node: 'v', port: 'in' } },
  ];
  const toRaw: BmEdge = { from: { node: 'r', port: 'raw' }, to: { node: 'v', port: 'in' } };

  it('is the value of its ports, and there is none before', () => {
    const project = (has: boolean, more: BmEdge[] = []) =>
      projectGraph({ nodes, edges: [...edges, ...more] }, () => null, {
        replyOf: () => (has ? reply : undefined),
      });
    const before = project(false);
    expect(before.nodes.r).toBeUndefined();
    const after = project(true);
    expect(after.nodes.r).toEqual({ type: 'input', value: { hex: '7b7d' } });
    expect(after.wires).toContainEqual({ from: 'r.out', to: 'j.in' });
    expect(after.nodes['r~reply~status']).toEqual({
      type: 'input',
      value: { text: '200', valueType: 'number' },
    });
    // What has cookies in it is covered as a Secret's value is
    expect(project(true, [toRaw]).nodes['r~reply~raw']).toEqual({
      type: 'input',
      value: { hex: '48' },
      secret: true,
    });
    // It's large, and nothing reads it
    expect(after.nodes['r~reply~raw']).toBeUndefined();
    expect(after.nodes['r~reply~replyCookies']).toMatchObject({ secret: true });
    // What goes in the place of a slot is there to be read, a reply or none
    for (const graph of [before, after]) expect(graph.nodes['r~sent~slot~id']).toBeDefined();
  });

  it('takes no wire of what is sent: the engine would refuse the whole sheet', () => {
    const { wires } = projectGraph(
      { nodes, edges: [...edges, wire('cookies'), wire('body')] },
      () => null,
      { replyOf: () => reply }
    );
    expect(wires?.filter(({ to }) => to.startsWith('r.'))).toEqual([]);
  });

  it('has the redirects as a list where a wire reads them', () => {
    const project = (covered: ReplyValues['covered'], more: BmEdge[] = []) =>
      projectGraph({ nodes, edges: [...edges, ...more] }, () => null, {
        replyOf: () => ({ ...reply, redirects: '48\n49', covered }),
      });
    const id = 'r~reply~redirects';
    expect(project([]).nodes[id]).toBeUndefined();
    const toList: BmEdge = {
      from: { node: 'r', port: 'redirects' },
      to: { node: 'v', port: 'in' },
    };
    const { nodes: sent, wires } = project(['redirects'], [toList]);
    expect(sent[id]).toMatchObject({ op: 'list.make.lines', params: { itemType: 'bytes' } });
    expect(sent[`${id}~text`]).toEqual({
      type: 'input',
      value: { text: '48\n49', valueType: 'text' },
      secret: true,
    });
    expect(wires).toContainEqual({ from: `${id}~text.out`, to: `${id}.in` });
  });

  it('has no Body when that is too large for it, and its other parts', () => {
    const { nodes: sent, wires } = projectGraph({ nodes, edges }, () => null, {
      replyOf: () => ({ ...reply, body: undefined }),
    });
    expect(sent.r).toBeUndefined();
    expect(wires?.some(({ from }) => from === 'r.out')).toBe(false);
    expect(sent['r~reply~status']).toBeDefined();
  });
});

it.each([
  ['http://api.example.com/items', true],
  ['HTTP://{{server}}/items', true],
  ['https://api.example.com/', false],
  ['api.example.com', false],
  ['localhost:8080/items', false],
  ['http://127.0.0.1/', false],
  ['http://[::1]:80/', false],
  ['', false],
])('%s goes to another computer without encryption: %s', (address, isPlain) => {
  expect(isPlainAddress(address)).toBe(isPlain);
});

it.each([
  ['names the reply it keeps', { source: 'reply-1' }, true, { source: 'reply-1' }],
  ['names none that it was told not to keep', { source: 'reply-1' }, false, {}],
])('a Request in a document opens, is written back as it was, and %s', (_, own, save, kept) => {
  const { method, address, parked, signIn: key, headers, body: sent, options } = newRequest();
  const node = {
    ...{ id: 'r', type: 'request.http', kindVersion: 1, x: 1, y: 2 },
    request: {
      ...{ method, address, parked, signIn: key, headers, body: sent, later: 2 },
      options: { ...options, save },
    },
    later: { a: 1 },
  };
  const document = JSON.parse(serializeManifest(createManifest('doc-a'))) as {
    sheets: { nodes: unknown[] }[];
  };
  document.sheets[0].nodes = [{ ...node, ...own }];
  const parsed = parseManifest(JSON.stringify(document));
  if (!parsed.success) throw new Error('refused');
  const sheet = sheetFromDoc(parsed.manifest.sheets[0]);
  expect(sheet.nodes[0]).toMatchObject({ kind: 'request.http', method, address });
  expect(sheetToDoc(sheet, parsed.manifest.sheets[0]).nodes).toEqual([{ ...node, ...kept }]);
});
