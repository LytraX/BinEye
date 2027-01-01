/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';
import { createManifest, parseManifest, serializeManifest } from '../format/bitsmixer';
import type { ChainDoc, InlineDataDoc, ManifestDoc } from '../format/bitsmixer/schema';
import { createEmptyDocument, parseDocument, serializeDocument } from '../format/words';
import { main } from '../headless/main';
import { CONTAINER, installHost, type StandIn, type StandInLog } from '../headless/test-host';
import { inputNode, opNode, viewNode, wire } from '../headless/test-documents';
import { encodingOf, loadEncoding } from '../tools/bitsmixer/encodings/encodings';
import { inlineBytes } from '../tools/bitsmixer/projection/inline-data';
import { bytesToHex, hexToBytes } from '../utils/hex';
import { REPLY_BUDGET } from './replies';
import { editDocumentTool } from './tools/edits';

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

const DOC = '/out/doc.bitsmixer.bineye';
const WORDS = '/out/numbers.bineye';
const encoder = new TextEncoder();

/** A container as the stand-in engine has it: its start, then the manifest's text */
function container(manifest: ManifestDoc): Uint8Array {
  const text = encoder.encode(serializeManifest(manifest));
  const all = new Uint8Array(CONTAINER.length + text.length);
  all.set(CONTAINER);
  all.set(text, CONTAINER.length);
  return all;
}

const manifestOf = (bytes: Uint8Array): ManifestDoc => {
  const read = parseManifest(new TextDecoder().decode(bytes.subarray(CONTAINER.length)));
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return read.manifest;
};

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** A document of two sheets: an Input wired into Hex encode into a Text view, and another */
function twoSheets(): ManifestDoc {
  const base = createManifest('doc-test');
  const read = parseManifest(
    JSON.stringify({
      ...base,
      sheets: [
        {
          ...base.sheets[0],
          displayName: 'Main',
          nodes: [
            { ...inputNode('in', 'src-1'), name: 'Data' },
            opNode('hex', 'encode.hex.encode'),
            viewNode('view', 'text', 'Shown'),
          ],
          edges: [wire('in', 'hex'), wire('hex', 'view')],
        },
        {
          id: 'sheet-2',
          displayName: 'Metadata',
          zoom: 1,
          pan: { x: 0, y: 0 },
          nodes: [{ ...inputNode('meta', 'src-2'), name: 'Meta' }],
          edges: [],
        },
      ],
      sources: [
        { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'abc' },
        { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
      ],
    })
  );
  if (!read.success) throw new Error('the test document');
  return read.manifest;
}

/** One tool call on a server that reads /work and reads and writes /out */
async function ask(name: string, args: object, given: StandIn = {}) {
  const request = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { _meta: META, name, arguments: args },
  };
  const log = installHost({
    folders: ['/work', '/out'],
    containers: true,
    otherValues: encoder.encode('v'),
    ...given,
    messages: [JSON.stringify(request)],
  });
  await main(['mcp', '--allow-read', '/work', '--allow-write', '/out']);
  const { result, error } = JSON.parse(log.stdout) as {
    error?: { message: string };
    result: {
      isError?: boolean;
      structuredContent: Record<string, unknown> & { error?: { key: string; text: string } };
    };
  };
  if (error) throw new Error(error.message);
  return { ...result, log };
}

/** A call on a copy of `manifest` at DOC, with its revision */
async function edit(manifest: ManifestDoc, edits: object[], given: StandIn = {}) {
  const bytes = container(manifest);
  const answer = await ask(
    'edit_document',
    { document: DOC, revision: sha256(bytes), edits },
    { files: { [DOC]: bytes }, ...given }
  );
  const written = answer.log.written[DOC];
  return { ...answer, bytes, written, manifest: written && manifestOf(written) };
}

const sheetOf = (manifest: ManifestDoc, name: string) =>
  manifest.sheets.find(s => s.displayName === name) as ManifestDoc['sheets'][number];

describe('edit_document', () => {
  it('adds a node, wires it and names it, and gives its id and the new revision', async () => {
    const { structuredContent, manifest, written } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'hash.sha2.digest', as: 'sha' },
      { do: 'connect', sheet: 'Main', from: 'Data', to: 'sha' },
      { do: 'add_node', sheet: 'Main', type: 'monitor.hex', as: 'view' },
      { do: 'connect', sheet: 'Main', from: 'sha', to: 'view' },
      { do: 'name_node', node: 'Main/view', name: 'Digest' },
    ]);
    expect(structuredContent.error).toBeUndefined();
    expect(structuredContent.nodes).toEqual({ sha: 'sheet-1/n1', view: 'sheet-1/n2' });
    expect(structuredContent.revision).toBe(sha256(written));
    const main = sheetOf(manifest, 'Main');
    expect(main.nodes.find(n => n.id === 'n1')).toMatchObject({
      type: 'op',
      op: 'hash.sha2.digest',
    });
    expect(main.nodes.find(n => n.id === 'n2')).toMatchObject({ name: 'Digest' });
    expect(main.edges).toContainEqual(
      expect.objectContaining({ from: { node: 'in', port: 'out' }, to: { node: 'n1', port: 'in' } })
    );
  });

  it('places a node added without a place beside what feeds it, and moves nothing else', async () => {
    const before = twoSheets();
    const { manifest } = await edit(before, [
      { do: 'add_node', sheet: 'Main', type: 'monitor.hex', as: 'v' },
      { do: 'connect', sheet: 'Main', from: 'hex', to: 'v' },
    ]);
    const main = sheetOf(manifest, 'Main');
    const added = main.nodes.find(n => n.id === 'n1') as { x: number; y: number };
    const hex = main.nodes.find(n => n.id === 'hex') as { x: number; y: number };
    expect(added.x).toBeGreaterThan(hex.x);
    for (const node of sheetOf(before, 'Main').nodes)
      expect(main.nodes.find(n => n.id === node.id)).toMatchObject({ x: node.x, y: node.y });
  });

  it('leaves the sheets it didn’t edit as they were, byte for byte', async () => {
    const before = twoSheets();
    // The file's keys in an order of their own, not the reader's
    const reversed = (value: object) => Object.fromEntries(Object.entries(value).reverse());
    const raw = JSON.parse(serializeManifest(before)) as { sheets: Record<string, unknown>[] };
    raw.sheets[0] = reversed({
      ...raw.sheets[0],
      nodes: (raw.sheets[0].nodes as object[]).map(reversed),
    });
    const text = JSON.stringify(raw, null, 2);
    const bytes = new Uint8Array([...CONTAINER, ...encoder.encode(text)]);
    const { log } = await ask(
      'edit_document',
      {
        document: DOC,
        revision: sha256(bytes),
        edits: [{ do: 'add_node', sheet: 'Metadata', type: 'monitor.hex' }],
      },
      { files: { [DOC]: bytes } }
    );
    const written = new TextDecoder().decode(log.written[DOC].subarray(CONTAINER.length));
    const sheetsOf = (manifest: string) => (JSON.parse(manifest) as typeof raw).sheets;
    expect(JSON.stringify(sheetsOf(written)[0], null, 2)).toBe(
      JSON.stringify(sheetsOf(text)[0], null, 2)
    );
    expect(sheetsOf(written)[1]).not.toEqual(sheetsOf(text)[1]);
  });

  it('keeps an Input’s new value in the document’s sources', async () => {
    const before = twoSheets();
    const { manifest } = await edit(before, [
      { do: 'set_value', sheet: 'Metadata', node: 'Meta', text: 'hello' },
      { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'v' },
      { do: 'connect', from: 'Metadata/Meta', to: 'v' },
    ]);
    expect(JSON.stringify(sheetOf(manifest, 'Main'))).toBe(JSON.stringify(sheetOf(before, 'Main')));
    expect(manifest.sources.find(s => s.id === 'src-2')).toMatchObject({ value: 'hello' });
  });

  it('makes each kind of edit', async () => {
    const { structuredContent, manifest } = await edit(twoSheets(), [
      { do: 'add_sheet', name: 'Work', as: 'w' },
      { do: 'add_node', sheet: 'w', type: 'input', as: 'i' },
      { do: 'set_value', node: 'i', hex: '00ff' },
      { do: 'add_node', sheet: 'w', type: 'encode.base64.encode', as: 'b64', at: { x: 400, y: 0 } },
      { do: 'set_param', node: 'b64', param: 'padding', value: false },
      { do: 'connect', from: 'i', to: 'b64' },
      { do: 'add_node', sheet: 'w', type: 'text.template.fill', as: 't' },
      { do: 'template_text', node: 't', text: 'value: {{v}}' },
      { do: 'add_node', sheet: 'w', type: 'monitor.report', as: 'r' },
      { do: 'report_text', node: 'r', text: 'Result: $x' },
      { do: 'add_node', sheet: 'w', type: 'monitor.check', as: 'c' },
      { do: 'connect', from: 'b64', to: 'c' },
      {
        do: 'add_check_rule',
        node: 'c',
        rule: { what: { input: 'a', prop: 'size' }, test: 'empty' },
      },
      { do: 'move_node', node: 'i', x: -100, y: 50 },
      { do: 'bypass', node: 'Main/hex', on: true },
      { do: 'rename_sheet', sheet: 'Metadata', name: 'Meta data' },
      { do: 'remove_node', node: 'Main/Shown' },
      { do: 'disconnect', to: 'Main/hex' },
    ]);
    expect(structuredContent.error).toBeUndefined();
    const work = sheetOf(manifest, 'Work');
    expect(work.nodes.map(n => n.type)).toEqual(['input', 'op', 'op', 'monitor', 'monitor']);
    expect(work.nodes[0]).toMatchObject({ x: -100, y: 50 });
    expect(work.nodes[1]).toMatchObject({ params: { padding: false } });
    expect(sheetOf(manifest, 'Main').nodes.map(n => n.id)).toEqual(['in', 'hex']);
    expect(sheetOf(manifest, 'Main').nodes[1]).toMatchObject({ bypass: true });
    expect(sheetOf(manifest, 'Main').edges).toEqual([]);
    expect(sheetOf(manifest, 'Meta data')).toBeDefined();
    expect(structuredContent.rules).toEqual({ 12: 'r1' });
    // What the edited sheets lack now: Hex encode's input, its wire taken away
    expect(structuredContent.errors).toEqual([
      { node: 'sheet-1/hex', text: 'Main/hex: nothing reaches its input “in”.' },
    ]);
  });

  it('adds a Secret by its name and form, and leaves its value to the user', async () => {
    const add = { do: 'add_node', type: 'secret', as: 'key', name: 'API_KEY', form: 'hex' };
    const { structuredContent, manifest } = await edit(twoSheets(), [
      { ...add, sheet: 'Main' },
      { do: 'connect', from: 'key', to: 'hex' },
    ]);
    expect(structuredContent.error).toBeUndefined();
    const secret = manifest.sheets[0].nodes.find(node => node.type === 'secret');
    expect(secret).toMatchObject({ name: 'API_KEY', form: 'hex' });
    const said = async (...edits: object[]) =>
      (await edit(twoSheets(), edits)).structuredContent.error?.text;
    const set = { do: 'set_value', node: 'key', hex: 'c0ffee' };
    const why = await said({ ...add, sheet: 'Main' }, set);
    expect(why).toContain('API_KEY is a secret: only the user can type its value');
    expect(why).not.toContain('c0ffee');
    const input = { do: 'add_node', type: 'input', sheet: 'Main', form: 'hex' };
    expect(await said(input)).toContain('form is a Secret’s alone');
  });

  it('leaves the secrets that the document keeps as they are, and never shows them', async () => {
    const key = { algorithm: 'argon2id', salt: 'c2FsdA==', more: 1 };
    const secrets = { version: 1, key, names: ['OLD_KEY'], nonce: 'bm9uY2U=', values: 'c2VhbGVk' };
    const { structuredContent, manifest } = await edit({ ...twoSheets(), secrets }, [
      { do: 'add_node', type: 'secret', name: 'API_KEY', form: 'hex', sheet: 'Main' },
    ]);
    expect(manifest.secrets).toEqual(secrets);
    const shown = JSON.stringify(structuredContent);
    for (const part of [key.salt, secrets.nonce, secrets.values]) expect(shown).not.toContain(part);
  });

  it('says a converter went between two types, and which', async () => {
    const { structuredContent } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'text.template.fill', as: 'crc' },
      { do: 'add_node', sheet: 'Main', type: 'encode.base64.encode', as: 'v' },
      { do: 'connect', from: 'crc', to: 'v' },
    ]);
    expect(structuredContent.converters).toEqual([
      expect.objectContaining({ edit: 2, wire: expect.stringContaining('Main/n1') }),
    ]);
  });

  it('refuses a rule a Check can’t have', async () => {
    const { structuredContent, written } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'monitor.check', as: 'c' },
      { do: 'add_check_rule', node: 'c', rule: { what: { input: 'a' }, test: 'shiny' } },
    ]);
    expect(structuredContent.error?.text).toContain('Edit 1 (add_check_rule; the first is 0)');
    expect(written).toBeUndefined();
  });

  describe('refuses, and writes nothing', () => {
    it.each([
      ['a wire the types refuse', [{ do: 'connect', sheet: 'Main', from: 'hex', to: 'Data' }]],
      [
        'a loop',
        [
          { do: 'add_node', sheet: 'Main', type: 'encode.hex.encode', as: 'h' },
          { do: 'connect', sheet: 'Main', from: 'hex', to: 'h' },
          { do: 'connect', sheet: 'Main', from: 'h', to: 'hex' },
        ],
      ],
      ['a name taken', [{ do: 'name_node', sheet: 'Main', node: 'Shown', name: 'Data' }]],
      ['a name for an op', [{ do: 'name_node', sheet: 'Main', node: 'hex', name: 'Hex' }]],
      ['a node it hasn’t', [{ do: 'remove_node', sheet: 'Main', node: 'nope' }]],
      ['an op that isn’t', [{ do: 'add_node', sheet: 'Main', type: 'no.such.op' }]],
      [
        'a parameter the op hasn’t',
        [{ do: 'set_param', node: 'Main/hex', param: 'nope', value: 1 }],
      ],
      ['repeat on a view', [{ do: 'repeat', node: 'Main/Shown', on: true }]],
      ['bypass of an Input', [{ do: 'bypass', node: 'Main/Data', on: true }]],
      [
        'the last sheet',
        [
          { do: 'remove_sheet', sheet: 'Main' },
          { do: 'remove_sheet', sheet: 'Metadata' },
        ],
      ],
      ['a sheet name taken', [{ do: 'rename_sheet', sheet: 'Main', name: 'Metadata' }]],
      ['no sheet said where there are two', [{ do: 'add_node', type: 'monitor.hex' }]],
      [
        'parameters for a node not an op',
        [{ do: 'add_node', sheet: 'Main', type: 'file', params: {} }],
      ],
      [
        'a field the edit doesn’t take',
        [{ do: 'add_node', sheet: 'Main', type: 'input', value: 'hello' }],
      ],
    ])('%s', async (_, edits) => {
      const { structuredContent, written, isError } = await edit(twoSheets(), edits);
      expect(isError).toBe(true);
      expect(structuredContent.error?.key).toBe('mcp.edits.refused');
      expect(structuredContent.error?.text).toContain(`Edit ${edits.length - 1} `);
      expect(written).toBeUndefined();
    });

    it('in the canvas’s words for a wire', async () => {
      const { structuredContent } = await edit(twoSheets(), [
        { do: 'add_node', sheet: 'Main', type: 'encode.hex.encode', as: 'h' },
        { do: 'connect', sheet: 'Main', from: 'hex', to: 'h' },
        { do: 'connect', sheet: 'Main', from: 'h', to: 'hex' },
      ]);
      expect(structuredContent.error?.text).toContain('loop');
    });

    it('with the name of the port that takes no such value', async () => {
      const { structuredContent } = await edit(twoSheets(), [
        { do: 'add_node', sheet: 'Main', type: 'list.join.join', as: 'j' },
        { do: 'connect', sheet: 'Main', from: 'hex', to: 'j' },
      ]);
      expect(structuredContent.error?.text).toContain('can’t be made: Items takes a list,');
    });

    it.each([0, 1, 2, 3])(
      'when the edit at %i of four fails, the file is the one read',
      async k => {
        const edits: object[] = [
          { do: 'add_node', sheet: 'Main', type: 'monitor.hex', as: 'a' },
          { do: 'add_node', sheet: 'Main', type: 'monitor.text', as: 'b' },
          { do: 'connect', sheet: 'Main', from: 'hex', to: 'a' },
          { do: 'name_node', sheet: 'Main', node: 'b', name: 'B' },
        ];
        edits[k] = { do: 'remove_node', sheet: 'Main', node: 'nothing' };
        const { written, structuredContent, log, bytes } = await edit(twoSheets(), edits);
        expect(written).toBeUndefined();
        expect(structuredContent.error?.text).toContain(`Edit ${k} `);
        expect(log.dropped).toEqual([DOC]);
        void bytes;
      }
    );
  });

  it('sets a List’s items, one a line, and refuses them as hex', async () => {
    const list = { do: 'add_node', sheet: 'Main', type: 'input.list', as: 'l' };
    const set = { do: 'set_value', node: 'l' };
    const { structuredContent, manifest } = await edit(twoSheets(), [
      list,
      { ...set, text: 'one\ntwo' },
    ]);
    expect(structuredContent.error).toBeUndefined();
    expect(manifest?.sources).toContainEqual(
      expect.objectContaining({ form: 'text', value: 'one\ntwo' })
    );
    const hex = await edit(twoSheets(), [list, { ...set, hex: '00' }]);
    expect(hex.structuredContent.error?.text).toContain('one item a line');
  });

  describe('set_value keeps what the Input had besides its value', () => {
    const withSource = (source: object) => {
      const manifest = twoSheets();
      const sources = manifest.sources.map(s =>
        s.id === 'src-2' ? { id: 'src-2', ...source } : s
      );
      return { ...manifest, sources } as ManifestDoc;
    };
    const origin = { path: '/home/a/key.txt', size: 2 };
    const set = (manifest: ManifestDoc, value: object, given: StandIn = {}) =>
      edit(manifest, [{ do: 'set_value', node: 'Meta', ...value }], given);
    const sourceOf = (manifest: ManifestDoc) => manifest.sources.find(s => s.id === 'src-2');

    it('a text in its encoding, its Enter, its file and what a newer BinEye wrote', async () => {
      const { manifest } = await set(
        withSource({
          ...{ kind: 'data', kindVersion: 2, mode: 'inline', form: 'text', value: 'x' },
          ...{ encoding: 'utf-16le', enter: 'crlf', name: 'key.txt', origin, later: { a: 1 } },
        }),
        { text: 'abd' }
      );
      const source = sourceOf(manifest);
      expect(source).toMatchObject({
        ...{ form: 'text', value: 'abd', encoding: 'utf-16le', enter: 'crlf' },
        ...{ name: 'key.txt', origin, later: { a: 1 } },
      });
      // "abd" in UTF-16, the low byte first
      expect(bytesToHex(inlineBytes(source as InlineDataDoc) as Uint8Array)).toBe('610062006400');
    });

    it('the bytes it had in the file don’t stay there', async () => {
      const masking = { seed: '00' };
      const { log, manifest, structuredContent } = await set(
        withSource({
          ...{ kind: 'data', kindVersion: 1, mode: 'embedded', form: 'hex' },
          ...{ size: 5000, entry: 'sources/src-2/1.bin', masking },
        }),
        { hex: '00ff' },
        { entries: ['mimetype', 'manifest.json', 'sources/src-2/1.bin', 'sources/gone/1.bin'] }
      );
      expect(structuredContent.error).toBeUndefined();
      expect(sourceOf(manifest)).toMatchObject({ mode: 'inline', form: 'hex', value: '00ff' });
      expect(log.commands.find(({ cmd }) => cmd === 'docCompact')?.drop).toContain(
        'sources/src-2/1.bin'
      );
    });

    it('and the app’s unknown kind of source keeps its entry', async () => {
      const manifest = twoSheets();
      manifest.sources.push({ id: 'src-9', kind: 'later', entry: 'sources/src-9/1.bin' } as never);
      const { log } = await set(manifest, { text: 'y' }, { entries: ['sources/src-9/1.bin'] });
      expect(log.commands.find(({ cmd }) => cmd === 'docCompact')?.drop ?? []).toEqual([]);
    });
  });

  describe('refuses what the canvas couldn’t make, with the edit’s place', () => {
    const op = (type: string) => ({ do: 'add_node', sheet: 'Main', type, as: 'n' });
    const param = (type: string, name: string, value: unknown) => [
      op(type),
      { do: 'set_param', node: 'n', param: name, value },
    ];
    const hash = 'hash.sha2.digest';
    const number = { do: 'add_node', sheet: 'Main', type: 'input.number', as: 'n' };
    const repeat = (fields: object) => [
      op('encode.hex.decode'),
      { do: 'repeat', node: 'n', ...fields },
    ];
    it.each([
      ['an option the parameter hasn’t', param(hash, 'variant', 'md99'), 'sha256'],
      ['text for a switch', param('encode.base64.encode', 'padding', 'yes'), 'true or false'],
      ['hex that isn’t whole bytes', param('list.split.split', 'separator', { hex: '2' }), 'hex'],
      ['a number past a parameter’s range', param('hash.shake.digest', 'length', -1), 'from'],
      [
        'a number past 64 bits for a parameter that takes negatives',
        param('generate.fill.counter', 'step', '18446744073709551626'),
        'from -9223372036854775808',
      ],
      [
        'an option among add_node’s params',
        [{ ...op(hash), params: { variant: 'md99' } }],
        'sha256',
      ],
      [
        'a word for a Number input',
        [number, { do: 'set_value', node: 'n', number: 'banana' }],
        'number',
      ],
      ['a repeat until something it can’t be', repeat({ until: 'banana' }), 'fails, same, count'],
      ['a repeat’s most times below one', repeat({ max: -4 }), 'max'],
      ['a field repeat hasn’t', repeat({ rule: 'x' }), 'rule'],
      [
        'two values for an Input',
        [{ do: 'set_value', node: 'Metadata/Meta', text: 'a', hex: '00' }],
        'only one',
      ],
      ['an as that is a place in the list', [{ ...op(hash), as: '1' }], 'can’t be a number'],
      [
        'one as for two nodes',
        [op(hash), { do: 'add_node', sheet: 'Main', type: 'monitor.hex', as: 'n' }],
        '“n”',
      ],
      ['a new sheet of a name taken', [{ do: 'add_sheet', name: ' Main ' }], 'Main'],
      [
        'a sheet renamed to a name taken',
        [{ do: 'rename_sheet', sheet: 'Main', name: 'Metadata' }],
        'Metadata',
      ],
    ])('%s', async (_, edits, words) => {
      const { structuredContent, written } = await edit(twoSheets(), edits);
      expect(structuredContent.error?.key).toBe('mcp.edits.refused');
      expect(structuredContent.error?.text).toContain(`Edit ${edits.length - 1} `);
      expect(structuredContent.error?.text).toContain(words);
      expect(structuredContent.error?.text).toMatch(/[.!?] Nothing was written\.$/);
      expect(written).toBeUndefined();
    });
  });

  it('takes a repeat’s own fields', async () => {
    const { manifest, structuredContent } = await edit(twoSheets(), [
      { do: 'repeat', node: 'Main/hex', until: 'count', max: 3 },
    ]);
    expect(structuredContent.error).toBeUndefined();
    expect(sheetOf(manifest, 'Main').nodes[1]).toMatchObject({
      repeat: { until: 'count', max: 3 },
    });
  });

  it('describe_document says that a node repeats, as the edit takes it, or is bypassed', async () => {
    const repeated = { until: 'count', max: 3, text: true, pass: 2 };
    const on = async (change: object) => {
      const { written } = await edit(twoSheets(), [{ node: 'Main/hex', ...change }]);
      const said = await askOf(written, 'describe_document', { node: 'Main/hex' });
      const full = await askOf(written, 'describe_document', { full: true });
      const sheets = full.structuredContent.sheets as { nodes: Nodes }[];
      const inFull = sheets[0].nodes.find(({ id }) => id === 'hex');
      return [said.structuredContent.node, inFull];
    };
    for (const node of await on({ do: 'repeat', ...repeated }))
      expect(node).toMatchObject({ repeat: repeated });
    for (const node of await on({ do: 'bypass' })) expect(node).toMatchObject({ bypass: true });
  });

  it('says what a run of the edited sheets fails with, at its node, as the canvas would', async () => {
    const { structuredContent, written } = await edit(
      twoSheets(),
      [{ do: 'move_node', node: 'Main/hex', x: 1, y: 2 }],
      {
        values: {
          'hex:out': { key: 'engine.errors.ioError' },
          'view:out': { key: 'engine.errors.ioError', node: 'hex' },
        },
      }
    );
    expect(written).toBeDefined();
    expect(structuredContent.errors).toEqual([
      { node: 'sheet-1/hex', text: expect.stringMatching(/^Main\/hex: /) as string },
    ]);
  });

  it('is quiet about the palette and the delay a sound picture doesn’t have', async () => {
    // One white pixel, Grey 8 (image-value.ts)
    const pixel = `ff${'424d493101000100' + '01000000'.repeat(2)}01${'00'.repeat(47)}`;
    const lacks = (id: string) => ({ key: `image.file.decode.errors.${id}`, node: 'n1' });
    const said = async (palette: ReturnType<typeof lacks>) =>
      (
        await edit(
          twoSheets(),
          [
            { do: 'add_node', sheet: 'Main', type: 'image.file.decode', as: 'pic' },
            { do: 'connect', from: 'hex', to: 'pic' },
          ],
          {
            values: {
              'n1:image': hexToBytes(pixel),
              'n1:palette': palette,
              'n1:delay': lacks('noDelay'),
              'n1:facts': encoder.encode('{"frames":1,"first":1}'),
            },
          }
        )
      ).structuredContent;
    expect((await said(lacks('noPalette'))).errors).toBeUndefined();
    expect((await said(lacks('checksum'))).errors).toHaveLength(1);
  });

  it('is quiet about an output that no list can hold, of a node run per item', async () => {
    const { structuredContent } = await edit(
      twoSheets(),
      [
        { do: 'add_node', sheet: 'Main', type: 'list.split.split', as: 'files' },
        { do: 'add_node', sheet: 'Main', type: 'image.file.decode', as: 'pic' },
        { do: 'connect', from: 'hex', to: 'files' },
        { do: 'connect', from: 'files', to: 'pic' },
      ],
      { otherValues: encoder.encode('{}') }
    );
    expect(structuredContent.revision).toBeDefined();
    expect(structuredContent.errors).toBeUndefined();
  });

  it('gives the new revision though the edited sheets can’t be run to the end', async () => {
    const cancelled = { jsonrpc: '2.0', method: 'notifications/nothing' };
    const { structuredContent, written } = await edit(
      twoSheets(),
      [{ do: 'move_node', node: 'Main/hex', x: 1, y: 2 }],
      { otherValues: undefined, arrive: { 'hex:out': [JSON.stringify(cancelled)] } }
    );
    expect(structuredContent.revision).toBe(sha256(written));
    expect(structuredContent.notRun).toContain('run_document');
  });

  it('names a wire’s converter in a session’s first call', async () => {
    const { structuredContent } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'text.template.fill', as: 't' },
      { do: 'add_node', sheet: 'Main', type: 'encode.base64.encode', as: 'b' },
      { do: 'connect', from: 't', to: 'b' },
    ]);
    expect(structuredContent.converters).toEqual([
      expect.objectContaining({ converter: 'Encode text' }),
    ]);
  });

  it('gives as many ids and errors as a reply has room for, the ids first, and counts the rest', async () => {
    const added = (count: number, more: (i: number) => object) =>
      Array.from({ length: count }, (_, i) => ({ do: 'add_node', sheet: 'Main', ...more(i) }));
    const views = await edit(
      twoSheets(),
      added(600, () => ({ type: 'monitor.hex' }))
    );
    const size = JSON.stringify(views.structuredContent).length;
    expect(size).toBeLessThanOrEqual(REPLY_BUDGET);
    // What an entry takes is counted as it is written: the room it has is used, to the last error
    expect(size).toBeGreaterThan(REPLY_BUDGET - 300);
    const { nodes, errors, left } = views.structuredContent as unknown as {
      nodes: Record<string, string>;
      errors: object[];
      left: Record<string, unknown>;
    };
    expect(Object.keys(nodes)).toHaveLength(600);
    expect(nodes[599]).toBe('sheet-1/n600');
    expect(errors.length).toBeLessThan(600);
    expect(JSON.stringify(left)).toContain(String(600 - errors.length));
  });

  it('says why a document can’t be read as describe_document does', async () => {
    const bytes = encoder.encode('not a document');
    const files = { files: { [DOC]: bytes } };
    const described = await ask('describe_document', { document: DOC }, files);
    const edited = await ask(
      'edit_document',
      { document: DOC, revision: sha256(bytes), edits: [{ do: 'add_sheet' }] },
      files
    );
    expect(edited.structuredContent.error).toEqual(described.structuredContent.error);
  });

  describe('a revision', () => {
    it('other than the file’s is refused before anything is read', async () => {
      const bytes = container(twoSheets());
      const { structuredContent, log } = await ask(
        'edit_document',
        { document: DOC, revision: '00'.repeat(32), edits: [{ do: 'add_sheet' }] },
        { files: { [DOC]: bytes } }
      );
      expect(structuredContent.error?.key).toBe('mcp.revision.changed');
      expect(log.written[DOC]).toBeUndefined();
    });

    it('that the file changed from while the edits were made is refused before it is replaced', async () => {
      let changed = false;
      const { structuredContent, log } = await edit(
        twoSheets(),
        [{ do: 'add_sheet', name: 'New' }],
        {
          beforeCommand: (command: Record<string, unknown>, at: StandInLog) => {
            if (command.cmd === 'docCompact' && !changed) {
              changed = true;
              at.change(DOC, 'changed meanwhile');
            }
          },
        }
      );
      expect(structuredContent.error?.key).toBe('mcp.revision.changed');
      expect(log.written[DOC]).toBeUndefined();
      expect(log.dropped).toContain(DOC);
    });

    it('is what describe_document and run_document give, the SHA-256 of the file', async () => {
      const bytes = container(twoSheets());
      const { structuredContent } = await ask(
        'describe_document',
        { document: DOC },
        { files: { [DOC]: bytes } }
      );
      expect(structuredContent.revision).toBe(sha256(bytes));
    });
  });

  describe('the folders the user allowed', () => {
    it('refuses a document in a folder only read, saying how to allow it', async () => {
      const at = '/work/doc.bitsmixer.bineye';
      const bytes = container(twoSheets());
      const { structuredContent, log } = await ask(
        'edit_document',
        { document: at, revision: sha256(bytes), edits: [{ do: 'add_sheet' }] },
        { files: { [at]: bytes } }
      );
      expect(structuredContent.error?.key).toBe('cli.write.readOnly');
      expect(structuredContent.error?.text).toContain('--allow-write');
      expect(log.written).toEqual({});
    });

    it('refuses a document outside them', async () => {
      const at = '/home/doc.bitsmixer.bineye';
      const bytes = container(twoSheets());
      const { structuredContent } = await ask(
        'edit_document',
        { document: at, revision: sha256(bytes), edits: [{ do: 'add_sheet' }] },
        { files: { [at]: bytes }, folders: ['/work', '/out', '/home'] }
      );
      expect(structuredContent.error?.key).toBe('cli.write.outside');
    });
  });
});

describe('create_document', () => {
  it('makes a BitsMixer document with its sheet named, and gives its revision', async () => {
    const { structuredContent, log } = await ask('create_document', {
      document: DOC,
      sheet: 'Packets',
    });
    const written = log.written[DOC];
    expect(structuredContent).toMatchObject({ tool: 'bitsmixer', sheet: 'Packets' });
    expect(structuredContent.revision).toBe(sha256(written));
    expect(manifestOf(written).sheets.map(s => s.displayName)).toEqual(['Packets']);
  });

  it('makes a Words document as the app’s New does', async () => {
    const document = '/out/numbers.words.bineye';
    const { log } = await ask('create_document', { document });
    const read = parseDocument(new TextDecoder().decode(log.written[document]));
    expect(read.success && read.document.sheets.map(s => s.type)).toEqual(['number']);
  });

  it('refuses an ending no new document has, and names those that have one', async () => {
    const { structuredContent, log } = await ask('create_document', { document: WORDS });
    expect(structuredContent.error?.key).toBe('mcp.tools.create_document.extension');
    expect(structuredContent.error?.text).toContain('.words.bineye');
    expect(log.written).toEqual({});
  });

  it('never over a file there', async () => {
    const { structuredContent, log } = await ask(
      'create_document',
      { document: DOC },
      { files: { [DOC]: 'mine' } }
    );
    expect(structuredContent.error?.key).toBe('mcp.tools.create_document.exists');
    expect(log.written).toEqual({});
  });

  it('not in a folder that isn’t there, and says so', async () => {
    const { structuredContent } = await ask('create_document', {
      document: '/out/none/new.bitsmixer.bineye',
    });
    expect(structuredContent.error?.key).toBe('mcp.write.noFolder');
    expect(structuredContent.error?.text).toContain('folder');
  });

  it('not in a folder only read', async () => {
    const { structuredContent } = await ask('create_document', {
      document: '/work/new.bitsmixer.bineye',
    });
    expect(structuredContent.error?.key).toBe('cli.write.readOnly');
  });
});

describe('a Words document', () => {
  it('takes its sheets’ edits and a calculator’s wire, and refuses one the canvas would', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const edits = [
      { do: 'set_width', sheet: 'Number A', bits: 16 },
      { do: 'set_number', sheet: 'Number A', value: '0x1234' },
      { do: 'add_sheet', type: 'calculator', name: 'Calc', as: 'c' },
      { do: 'add_node', sheet: 'c', type: 'number', as: 'a' },
      { do: 'add_node', sheet: 'c', type: 'monitor.number', as: 'm' },
      { do: 'set_value', sheet: 'c', node: 'a', value: '42' },
      { do: 'connect', sheet: 'c', from: 'a', to: 'm' },
    ];
    const { structuredContent, log } = await ask(
      'edit_document',
      { document: WORDS, revision: sha256(bytes), edits },
      { files: { [WORDS]: bytes } }
    );
    expect(structuredContent.error).toBeUndefined();
    const read = parseDocument(new TextDecoder().decode(log.written[WORDS]));
    if (!read.success) throw new Error('not read');
    const [numbers, calc] = read.document.sheets;
    expect(numbers).toMatchObject({ int: 0x1234n, intResolution: 16 });
    expect(calc).toMatchObject({ type: 'calculator', displayName: 'Calc' });
    expect(calc.type === 'calculator' && calc.edges).toHaveLength(1);

    const refused = await ask(
      'edit_document',
      {
        document: WORDS,
        revision: sha256(bytes),
        edits: [
          { do: 'add_sheet', type: 'calculator', as: 'c' },
          { do: 'add_node', sheet: 'c', type: 'monitor.number', as: 'm' },
          { do: 'add_node', sheet: 'c', type: 'monitor.number', as: 'n' },
          { do: 'connect', sheet: 'c', from: 'm', to: 'n' },
        ],
      },
      { files: { [WORDS]: bytes } }
    );
    expect(refused.structuredContent.error?.key).toBe('mcp.edits.refused');
    expect(refused.log.written).toEqual({});
  });

  it('asks for the sheet where several could be meant', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const { structuredContent } = await ask(
      'edit_document',
      {
        document: WORDS,
        revision: sha256(bytes),
        edits: [
          { do: 'add_sheet', type: 'calculator', name: 'C' },
          { do: 'add_sheet', type: 'calculator', name: 'D' },
          { do: 'add_node', type: 'number' },
        ],
      },
      { files: { [WORDS]: bytes } }
    );
    expect(structuredContent.error?.text).toContain('say which in sheet. Its sheets: “C”, “D”.');
  });

  it('gives a Number the width its value needs, as typing it does, and cuts no sheet’s number', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const numbers = { wide: '48879', hex: '0x1000', low: '-200', small: 7 };
    const set = Object.entries(numbers).flatMap(([as, value]) => [
      { do: 'add_node', sheet: 'c', type: 'number', as },
      { do: 'set_value', sheet: 'c', node: as, value },
    ]);
    const edits = [{ do: 'add_sheet', type: 'calculator', as: 'c', name: 'Calc' }, ...set];
    const document = { document: WORDS, revision: sha256(bytes) };
    const { log } = await ask(
      'edit_document',
      { ...document, edits },
      { files: { [WORDS]: bytes } }
    );
    const read = parseDocument(new TextDecoder().decode(log.written[WORDS]));
    const calc = read.success ? read.document.sheets[1] : undefined;
    expect(calc).toMatchObject({
      nodes: [
        { int: 48879n, intResolution: 16 },
        { int: 0x1000n, intResolution: 16 },
        { int: 0xff38n, intResolution: 16, signMap: { '0:16': true } },
        { int: 7n, intResolution: 8 },
      ],
    });

    const cut = await ask(
      'edit_document',
      {
        ...document,
        edits: [
          { do: 'set_width', sheet: 'Number A', bits: 8 },
          { do: 'set_number', sheet: 'Number A', value: 256 },
        ],
      },
      { files: { [WORDS]: bytes } }
    );
    expect(cut.structuredContent.error?.text).toContain('set_width to 16');
    expect(cut.log.written).toEqual({});
  });

  it('has the sign of its Numbers and monitors described with their values', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const edits = [
      { do: 'add_sheet', type: 'calculator', as: 'c', name: 'Calc' },
      { do: 'add_node', sheet: 'c', type: 'number', as: 'a', name: 'In' },
      { do: 'set_value', sheet: 'c', node: 'a', value: 52975 },
      { do: 'add_node', sheet: 'c', type: 'number', as: 'l', link: 'Number A' },
      ...['m', 'u'].flatMap(as => [
        { do: 'add_node', sheet: 'c', type: 'monitor.number', as, name: as },
        { do: 'connect', sheet: 'c', from: 'a', to: as },
      ]),
      { do: 'set_sign', sheet: 'c', node: 'u', signed: false },
      { do: 'set_sign', sheet: 'c', node: 'l', signed: true },
    ];
    const made = await ask(
      'edit_document',
      { document: WORDS, revision: sha256(bytes), edits },
      { files: { [WORDS]: bytes } }
    );
    const files = { [WORDS]: made.log.written[WORDS] };
    const ids = made.structuredContent.nodes as Record<string, string>;
    const read = await ask(
      'describe_document',
      { document: WORDS, full: true, values: true },
      { files }
    );
    const text = JSON.stringify(read.structuredContent);
    const described = (called: string) => {
      const id = ids[called].split('/')[1];
      const found: Record<string, unknown>[] = [];
      JSON.parse(text, (_key, value: Record<string, unknown>) => {
        if (value && typeof value === 'object' && (value.id === id || value.id === ids[called]))
          found.push(value);
        return value;
      });
      return found;
    };
    const signed = (of: boolean) =>
      expect.arrayContaining([
        expect.objectContaining({ params: expect.objectContaining({ signed: of }) as unknown }),
      ]) as unknown;
    expect(described('m')).toEqual(signed(true));
    expect(described('u')).toEqual(signed(false));
    expect(described('l')).toEqual(signed(true));
    expect(described('a')).toEqual(signed(false));
    expect(text).toContain('"text":"52975","bits":16,"signed":false');

    const run = await ask('run_document', { document: WORDS, outputs: ['m', 'u'] }, { files });
    const given = JSON.stringify(run.structuredContent);
    expect(given).toContain('"number":-12561');
    expect(given).toContain('"number":52975');
  });

  it('holds no number past 1024 bits, in a sheet or a calculator', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const most = 2n ** 1024n - 1n;
    const of = (value: string): object[][] => [
      [
        { do: 'set_width', sheet: 'Number A', bits: 1024 },
        { do: 'set_number', sheet: 'Number A', value },
      ],
      [
        { do: 'add_sheet', type: 'calculator', as: 'c', name: 'Calc' },
        { do: 'add_node', sheet: 'c', type: 'number', as: 'a' },
        { do: 'set_value', sheet: 'c', node: 'a', value },
      ],
    ];
    const make = (edits: object[]) =>
      ask(
        'edit_document',
        { document: WORDS, revision: sha256(bytes), edits },
        { files: { [WORDS]: bytes } }
      );
    for (const value of [`0x${(most + 1n).toString(16)}`, `-${most}`])
      for (const edits of of(value)) {
        const { structuredContent, log } = await make(edits);
        expect(structuredContent.error?.text).toContain('1024 bits');
        expect(log.written).toEqual({});
      }
    for (const edits of of(`${most}`))
      expect((await make(edits)).structuredContent.error).toBeUndefined();
  });

  it('takes a calculator’s node as its reply names it', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const first = await ask(
      'edit_document',
      {
        document: WORDS,
        revision: sha256(bytes),
        edits: [
          { do: 'add_sheet', type: 'calculator', as: 'c', name: 'Calc' },
          { do: 'add_node', sheet: 'c', type: 'number', as: 'a' },
        ],
      },
      { files: { [WORDS]: bytes } }
    );
    const now = first.log.written[WORDS];
    const { a } = first.structuredContent.nodes as Record<string, string>;
    const { structuredContent } = await ask(
      'edit_document',
      {
        document: WORDS,
        revision: sha256(now),
        edits: [{ do: 'set_value', sheet: 'Calc', node: a, value: 5 }],
      },
      { files: { [WORDS]: now } }
    );
    expect(structuredContent.error).toBeUndefined();
  });

  it('wires a calculator node named alone into its first free input', async () => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const edits = [
      { do: 'add_sheet', type: 'calculator', as: 'c' },
      { do: 'add_node', sheet: 'c', type: 'number', as: 'a' },
      { do: 'add_node', sheet: 'c', type: 'number', as: 'b' },
      { do: 'add_node', sheet: 'c', type: 'operation', operation: 'add', as: 'op' },
      { do: 'connect', sheet: 'c', from: 'a', to: 'op' },
      { do: 'connect', sheet: 'c', from: 'b', to: 'op' },
    ];
    const { log } = await ask(
      'edit_document',
      { document: WORDS, revision: sha256(bytes), edits },
      { files: { [WORDS]: bytes } }
    );
    const read = parseDocument(new TextDecoder().decode(log.written[WORDS]));
    if (!read.success) throw new Error('not read');
    const calc = read.document.sheets[1];
    expect(calc.type === 'calculator' && calc.edges.map(e => e.to.port).sort()).toEqual([
      'input-a',
      'input-b',
    ]);
  });
});

describe('a calculator’s wire', () => {
  const START = [
    { do: 'add_sheet', type: 'calculator', as: 'c' },
    { do: 'add_node', sheet: 'c', type: 'number', as: 'a' },
    { do: 'add_node', sheet: 'c', type: 'monitor.number', as: 'm', at: { x: 0, y: 400 } },
  ];
  const WIRE = { do: 'connect', sheet: 'c', from: 'a', to: 'm' };
  async function calculatorWith(edits: object[]) {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const { structuredContent, log } = await ask(
      'edit_document',
      { document: WORDS, revision: sha256(bytes), edits: [...START, ...edits] },
      { files: { [WORDS]: bytes } }
    );
    return { error: structuredContent.error?.text, written: log.written[WORDS] };
  }

  it('goes at the sides given, and keeps them when it is made again', async () => {
    const { written } = await calculatorWith([
      { ...WIRE, fromSide: 'bottom', toSide: 'top' },
      { ...WIRE, toSide: 'left' },
    ]);
    const { structuredContent } = await ask(
      'describe_document',
      { document: WORDS, full: true },
      { files: { [WORDS]: written } }
    );
    const sheets = structuredContent.sheets as { wires?: object[] }[];
    const [wire] = sheets.flatMap(({ wires = [] }) => wires);
    expect(wire).toMatchObject({ fromSide: 'bottom' });
    expect(wire).not.toHaveProperty('toSide');
  });

  it('goes at the usual sides without them, and not where a bend has no port', async () => {
    const { written } = await calculatorWith([WIRE]);
    const read = parseDocument(new TextDecoder().decode(written));
    if (!read.success) throw new Error('not read');
    const calc = read.document.sheets[1] as { edges: object[] };
    expect(calc.edges).toHaveLength(1);
    expect(calc).not.toHaveProperty('twinSockets');
    for (const edge of calc.edges) expect(edge).not.toHaveProperty('fromTwin');
    const bent = await calculatorWith([
      { do: 'add_node', sheet: 'c', type: 'reroute', as: 'bend' },
      { ...WIRE, to: 'bend', toSide: 'top' },
    ]);
    expect(bent.error).toContain('no ports at its top');
  });

  it('and its nodes have a place, not a size', async () => {
    const { error, written } = await calculatorWith([
      { do: 'add_node', sheet: 'c', type: 'number', at: { x: 0, y: 0, width: 90 } },
    ]);
    expect(error).toContain('at has no field “width”. Its fields: x, y.');
    expect(written).toBeUndefined();
  });
});

describe('a Words document’s edits the app couldn’t make', () => {
  const calc = { do: 'add_sheet', type: 'calculator', name: 'Calc', as: 'c' };
  const node = (as: string, more: object = {}) => ({
    ...{ do: 'add_node', sheet: 'c', type: 'number', as },
    ...more,
  });
  it.each([
    ['a new sheet of a name taken', [{ ...calc, name: 'Number A ' }], 'Number A'],
    [
      'a sheet renamed to a name taken',
      [calc, { do: 'rename_sheet', sheet: 'c', name: 'Number A' }],
      'Number A',
    ],
    [
      'two nodes of one name',
      [calc, node('a', { name: 'Key' }), node('b', { name: ' Key' })],
      'Key',
    ],
    ['a name too long', [calc, node('a', { name: 'n'.repeat(200) })], ''],
    ['a sheet of a type there isn’t', [{ ...calc, type: 'banana' }], 'calculator'],
    [
      'an operation there isn’t',
      [calc, node('a', { type: 'operation', operation: 'nope' })],
      'add, ',
    ],
  ])('%s', async (_, edits, words) => {
    const bytes = encoder.encode(serializeDocument(createEmptyDocument('n1')));
    const { structuredContent, log } = await ask(
      'edit_document',
      { document: WORDS, revision: sha256(bytes), edits },
      { files: { [WORDS]: bytes } }
    );
    expect(structuredContent.error?.text).toContain(`Edit ${edits.length - 1} `);
    expect(structuredContent.error?.text).toContain(words);
    expect(log.written).toEqual({});
  });
});

describe('arrange_sheet', () => {
  it('arranges the nodes given and leaves the others', async () => {
    const manifest = twoSheets();
    const bytes = container(manifest);
    const before = sheetOf(manifest, 'Main').nodes;
    const { structuredContent, log } = await ask(
      'arrange_sheet',
      { document: DOC, revision: sha256(bytes), sheet: 'Main', nodes: ['Shown', 'hex'] },
      { files: { [DOC]: bytes } }
    );
    expect(structuredContent.error).toBeUndefined();
    const [input, hex, view] = sheetOf(manifestOf(log.written[DOC]), 'Main').nodes;
    expect(input).toMatchObject({ x: before[0].x, y: before[0].y });
    expect(hex.x).toBeLessThan(view.x);
    expect([hex.x, hex.y]).not.toEqual([input.x, input.y]);
  });

  it('puts the input first and the view last, left to right', async () => {
    const manifest = twoSheets();
    const main = sheetOf(manifest, 'Main');
    // Each where the other should be
    main.nodes = main.nodes.map((n, i) => ({ ...n, x: 1000 - i * 400, y: i * 7 }));
    const bytes = container(manifest);
    const { structuredContent, log } = await ask(
      'arrange_sheet',
      { document: DOC, revision: sha256(bytes), sheet: 'Main' },
      { files: { [DOC]: bytes } }
    );
    expect(structuredContent.moved).toBe(3);
    const xs = sheetOf(manifestOf(log.written[DOC]), 'Main').nodes.map(n => n.x);
    expect(xs[0]).toBeLessThan(xs[1]);
    expect(xs[1]).toBeLessThan(xs[2]);
  });
});

describe('save_chain', () => {
  it('moves nodes into a chain of the document, its instance wired in their place', async () => {
    const bytes = container(twoSheets());
    const { structuredContent, log } = await ask(
      'save_chain',
      { document: DOC, revision: sha256(bytes), sheet: 'Main', nodes: ['hex'], name: 'To hex' },
      { files: { [DOC]: bytes } }
    );
    expect(structuredContent.error).toBeUndefined();
    const written = manifestOf(log.written[DOC]);
    expect(written.chains).toHaveLength(1);
    const main = sheetOf(written, 'Main');
    const instance = main.nodes.find(n => n.type === 'chain');
    expect(instance).toBeDefined();
    expect(
      main.edges.filter(e => e.to.node === instance?.id || e.from.node === instance?.id)
    ).toHaveLength(2);
    expect(log.written).not.toHaveProperty('library');
    expect(structuredContent).toMatchObject({
      inputs: [{ type: 'bytes' }],
      outputs: [{ type: 'bytes' }],
    });
  });

  describe('with a long value the document embeds', () => {
    const ENTRY = 'sources/src-1/1.bin';
    const LIMIT = 64 * 1024;
    const bytesIn = (encoding: string, text: string) => {
      const made = encodingOf(encoding)?.encode(text);
      if (!made?.ok) throw new Error(encoding);
      return made.bytes;
    };

    /** save_chain of the Input and what reads it, the Input's value in an entry */
    async function save(
      value: Uint8Array,
      look: object,
      more: StandIn = {},
      nodes = ['in', 'hex']
    ) {
      const manifest = twoSheets();
      const source = { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'embedded' };
      manifest.sources[0] = {
        ...{ ...source, size: value.length, entry: ENTRY, masking: null },
        ...look,
      } as never;
      const bytes = container(manifest);
      const answer = await ask(
        'save_chain',
        { document: DOC, revision: sha256(bytes), sheet: 'Main', nodes, name: 'Long' },
        { files: { [DOC]: bytes }, entryBytes: { [ENTRY]: value }, ...more }
      );
      const written = answer.log.written[DOC];
      return { ...answer, written: written && manifestOf(written) };
    }

    const refusedWith = ({ structuredContent, written }: Awaited<ReturnType<typeof save>>) => {
      expect(written).toBeUndefined();
      return structuredContent.error?.text;
    };

    beforeAll(async () => {
      for (const id of ['windows-1253', 'gb18030']) await loadEncoding(id);
    });
    // Node has more of `crypto` than the program gives its script (headless/globals.ts)
    beforeEach(() => {
      jest.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
        throw new TypeError('not a function');
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['utf-8', 'ένα\r\ntwo\r\n'.repeat(400), { enter: 'crlf' }],
      ['windows-1253', 'Ελλάδα\n'.repeat(2000), {}],
      ['gb18030', '汉字\n'.repeat(1700), { enter: 'cr' }],
    ])('takes a text in %s as that text', async (encoding, text, enter) => {
      const own = { ...(encoding === 'utf-8' ? {} : { encoding }), ...enter };
      const value = bytesIn(encoding, text);
      const { structuredContent, written, log } = await save(value, { form: 'text', ...own });
      expect(structuredContent.error).toBeUndefined();
      const [chain] = written.chains as ChainDoc[];
      expect(chain.sources).toEqual([
        expect.objectContaining({ form: 'text', value: text, ...own }),
      ]);
      expect(written.sources.map(({ id }) => id)).toEqual(['src-2']);
      expect(log.commands.find(({ cmd }) => cmd === 'docCompact')?.drop).toEqual([ENTRY]);
    });

    it('takes 64 KiB of hex, and names the Input of one byte more without reading it', async () => {
      const value = new Uint8Array(LIMIT).map((_, i) => i * 31);
      const { written } = await save(value, { form: 'hex' });
      const [chain] = written.chains as ChainDoc[];
      expect(chain.sources[0].value === bytesToHex(value)).toBe(true);
      const longer = await save(new Uint8Array(LIMIT + 1), { form: 'hex' });
      expect(refusedWith(longer)).toContain('at most 64 KiB (Data would hold 65537 bytes)');
      expect(longer.log.commands.some(({ cmd }) => cmd === 'readInputBytes')).toBe(false);
    });

    it('reads nothing that stays outside the chain', async () => {
      const value = new Uint8Array(3 * LIMIT);
      const { structuredContent, log } = await save(value, { form: 'hex' }, {}, ['hex']);
      expect(structuredContent.error).toBeUndefined();
      expect(log.commands.some(({ cmd }) => cmd === 'readInputBytes')).toBe(false);
    });

    it.each<[string, object, StandIn]>([
      ['isn’t there', {}, { entryBytes: {} }],
      ['is shorter than its source says', { size: 5001 }, {}],
      ['the engine can’t read', {}, { failsCommand: ({ cmd }) => cmd === 'readInputBytes' }],
      ['is a text in an encoding this build lacks', { form: 'text', encoding: 'x-later' }, {}],
    ])('names the Input whose value %s, and writes nothing', async (_, look, more) => {
      const answer = await save(new Uint8Array(5000).fill(65), { form: 'hex', ...look }, more);
      expect(refusedWith(answer)).toBe('The data of Data can’t be read, so it can’t go in a chain');
    });

    it('names the Input whose value is damaged in the file, unless it was edited since', async () => {
      const value = new Uint8Array(5000).fill(65);
      const more = { marks: { [ENTRY]: [5000, 1] } } satisfies StandIn;
      expect(refusedWith(await save(value, { form: 'hex' }, more))).toBe(
        'Data is damaged in the file, so it can’t go in a chain'
      );
      const patch = [{ at: 0, delete: 1, hex: '42' }];
      const edited = await save(value, { form: 'hex', kindVersion: 2, patch }, more);
      expect(edited.structuredContent.error).toBeUndefined();
      expect(edited.written.chains).toHaveLength(1);
    });
  });
});

/** A call on the document another call wrote */
const askOf = (bytes: Uint8Array, name: string, args: object) =>
  ask(name, { document: DOC, ...args }, { files: { [DOC]: bytes }, manifest: manifestOf(bytes) });

type Nodes = { id: string; [field: string]: unknown }[];

const RULE = {
  what: { input: 'a', prop: 'value' },
  test: 'eq',
  against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
};

/** A Check on the sheet Main, its a the Input's bytes */
const WITH_CHECK = [
  { do: 'add_node', sheet: 'Main', type: 'monitor.check', as: 'c' },
  { do: 'connect', sheet: 'Main', from: 'hex', to: 'c' },
];

/** The rules a text gives as JSON */
function objectsIn(text: string): unknown[] {
  return [...text.matchAll(/\{"what".*?\}\}\}/g)].map(([found]) => JSON.parse(found) as unknown);
}

describe('where nodes lie', () => {
  it('is given with each node’s size, in a sheet and for one node', async () => {
    const bytes = container(twoSheets());
    const { structuredContent } = await askOf(bytes, 'describe_document', { full: true });
    const [main] = structuredContent.sheets as { nodes: Nodes }[];
    for (const node of main.nodes)
      expect(node).toMatchObject({
        x: expect.any(Number) as number,
        y: expect.any(Number) as number,
        width: expect.any(Number) as number,
        height: expect.any(Number) as number,
      });
    const one = await askOf(bytes, 'describe_document', { node: 'Main/hex' });
    expect(one.structuredContent.node).toMatchObject({ x: 0, y: 0, width: 300, height: 170 });
  });

  it('says which nodes an edit put over others, and only those', async () => {
    const { structuredContent } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'over', at: { x: 100, y: 50 } },
      { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'free', at: { x: 0, y: 900 } },
      { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'placed' },
    ]);
    // The three of Main are at one place already, and no edit moved them
    expect(structuredContent.over).toEqual([{ node: 'sheet-2/n1', nodes: ['sheet-2/meta'] }]);
  });

  it('takes a node away from a wide or a long Input', async () => {
    const before = twoSheets();
    (before.sources[1] as { value: string }).value = 'a line of text\n'.repeat(40);
    const { manifest } = await edit(before, [
      { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'v' },
      { do: 'add_node', sheet: 'Metadata', type: 'encode.hex.encode', as: 'h' },
      { do: 'connect', sheet: 'Metadata', from: 'Meta', to: 'h' },
    ]);
    const { nodes } = sheetOf(manifest, 'Metadata');
    // Drawn 600 by 338: a field of 240 at most
    for (const node of nodes.slice(1))
      expect(node.x >= 600 || node.y >= 338 || node.y <= -346 || node.x <= -600).toBe(true);
  });
});

describe('the sides of a wire', () => {
  const at = (x: number, y: number) => ({ at: { x, y } });
  const HASH = { do: 'add_node', sheet: 'Metadata', type: 'hash.sha2.digest' };
  const VIEW = { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex' };
  const CONNECT = { do: 'connect', sheet: 'Metadata' };
  const wires = (manifest: ManifestDoc, name = 'Metadata') => {
    const { edges, twinSockets = [] } = sheetOf(manifest, name) as {
      edges: { from: { node: string }; to: { node: string } }[];
      twinSockets?: { from: object; to: object; fromTwin?: true; toTwin?: true }[];
    };
    return edges.map(({ from, to }) => {
      const twin = twinSockets.find(
        one => JSON.stringify([one.from, one.to]) === JSON.stringify([from, to])
      );
      return [
        from.node,
        to.node,
        twin?.fromTwin ? 'bottom' : 'right',
        twin?.toTwin ? 'top' : 'left',
      ];
    });
  };

  it('follow the places when the call has made them all: under is bottom to top', async () => {
    const { manifest, written } = await edit(twoSheets(), [
      { ...HASH, as: 'under', ...at(0, 300) },
      { ...HASH, as: 'right', ...at(700, 0) },
      { ...CONNECT, from: 'Meta', to: 'under' },
      { ...CONNECT, from: 'Meta', to: 'right' },
      { ...VIEW, as: 'moved', ...at(900, 900) },
      { ...CONNECT, from: 'under', to: 'moved' },
      { do: 'move_node', node: 'moved', x: 0, y: 600 },
    ]);
    expect(wires(manifest)).toEqual([
      ['meta', 'n1', 'bottom', 'top'],
      ['meta', 'n2', 'right', 'left'],
      ['n1', 'n3', 'bottom', 'top'],
    ]);
    const whole = await askOf(written, 'describe_document', { full: true, sheets: ['Metadata'] });
    const [sheet] = whole.structuredContent.sheets as { wires: object[] }[];
    expect(sheet.wires[0]).toMatchObject({ fromSide: 'bottom', toSide: 'top' });
    expect(sheet.wires[1]).not.toHaveProperty('fromSide');
    const one = await askOf(written, 'describe_document', { node: 'Metadata/n1' });
    const { wiresIn, wiresOut } = one.structuredContent as Record<string, object[]>;
    for (const wire of [...wiresIn, ...wiresOut])
      expect(wire).toMatchObject({ fromSide: 'bottom', toSide: 'top' });
  });

  it('stay as the call gives them, each on its own, and change when a node moves', async () => {
    const first = await edit(twoSheets(), [
      { ...HASH, as: 'h', ...at(0, 300) },
      { ...CONNECT, from: 'Meta', to: 'h', fromSide: 'right' },
      { ...VIEW, as: 'v', ...at(400, 300) },
      { ...CONNECT, from: 'h', to: 'v', toSide: 'top' },
    ]);
    expect(wires(first.manifest)).toEqual([
      ['meta', 'n1', 'right', 'top'],
      ['n1', 'n2', 'right', 'top'],
    ]);
    // The view's wire follows it; the other one's nodes stay, and so does it
    const second = await edit(first.manifest, [
      { do: 'move_node', node: 'Metadata/n2', x: 400, y: 310 },
    ]);
    expect(wires(second.manifest)).toEqual([
      ['meta', 'n1', 'right', 'top'],
      ['n1', 'n2', 'right', 'left'],
    ]);
    // The same wire made again at other sides
    const third = await edit(second.manifest, [
      { ...CONNECT, from: 'n1', to: 'n2', fromSide: 'bottom' },
    ]);
    expect(wires(third.manifest)[1]).toEqual(['n1', 'n2', 'bottom', 'left']);
  });

  it.each([
    [{ ...CONNECT, from: 'Meta', to: 'h', toSide: 'up' }, 'toSide is one of: left, top.'],
    [{ ...CONNECT, from: 'Meta', to: 'h', fromSide: 'top' }, 'fromSide is one of: right, bottom.'],
    [
      { ...CONNECT, from: 'h', to: 'bend', toSide: 'top' },
      'This node has no ports at its top: wire it at its left.',
    ],
  ])('that aren’t there are refused: %j', async (wire, sentence) => {
    const { structuredContent, written } = await edit(twoSheets(), [
      { ...HASH, as: 'h' },
      { do: 'add_node', sheet: 'Metadata', type: 'reroute', as: 'bend' },
      wire,
    ]);
    expect(structuredContent.error?.text).toContain(sentence);
    expect(written).toBeUndefined();
  });

  it('follow arrange_sheet, though no node has to move', async () => {
    const { manifest } = await edit(twoSheets(), [
      { ...HASH, as: 'h', ...at(0, 300) },
      { ...CONNECT, from: 'Meta', to: 'h' },
    ]);
    const arrange = async (given: ManifestDoc) => {
      const bytes = container(given);
      const { structuredContent, log } = await ask(
        'arrange_sheet',
        { document: DOC, revision: sha256(bytes), sheet: 'Metadata' },
        { files: { [DOC]: bytes } }
      );
      return { reply: structuredContent, manifest: manifestOf(log.written[DOC]) };
    };
    expect(wires(manifest)).toEqual([['meta', 'n1', 'bottom', 'top']]);
    const once = await arrange(manifest);
    expect(wires(once.manifest)).toEqual([['meta', 'n1', 'right', 'left']]);
    const wired = await edit(once.manifest, [
      { ...CONNECT, from: 'Meta', to: 'n1', fromSide: 'bottom', toSide: 'top' },
    ]);
    const again = await arrange(wired.manifest);
    expect(again.reply).toMatchObject({ moved: 0 });
    expect(again.reply).not.toHaveProperty('behind');
    expect(wires(again.manifest)).toEqual([['meta', 'n1', 'right', 'left']]);
  });
});

describe('a wire that passes behind a node', () => {
  const ADD = { do: 'add_node', sheet: 'Metadata' };

  it('is named with its ends and the node, and not once the node is out of its way', async () => {
    const made = await edit(twoSheets(), [
      { ...ADD, type: 'encode.hex.encode', as: 'a', at: { x: 0, y: 1000 } },
      { ...ADD, type: 'monitor.hex', as: 'v', at: { x: 1000, y: 1000 } },
      { do: 'connect', from: 'a', to: 'v' },
      { ...ADD, type: 'hash.sha2.digest', as: 'between', at: { x: 500, y: 1000 } },
    ]);
    expect(made.structuredContent.behind).toEqual([
      { from: 'sheet-2/n1.out', to: 'sheet-2/n2.in', nodes: ['sheet-2/n3'] },
    ]);
    // Nothing the call put has to do with it
    const other = await edit(made.manifest, [{ ...ADD, type: 'input', at: { x: 0, y: 3000 } }]);
    expect(other.structuredContent).not.toHaveProperty('behind');
    const moved = await edit(made.manifest, [
      { do: 'move_node', node: 'Metadata/n3', x: 500, y: 2000 },
    ]);
    expect(moved.structuredContent).not.toHaveProperty('behind');
  });

  it('isn’t made by the place BinEye picks: an op with a tall view, then its Check', async () => {
    const before = twoSheets();
    const main = sheetOf(before, 'Main');
    const places = [
      { x: 0, y: 0 },
      { x: 680, y: 0 },
      { x: 1060, y: 0, width: 400, height: 800 },
    ];
    main.nodes = main.nodes.map((n, i) => ({ ...n, ...places[i] }));
    const { structuredContent, manifest } = await edit(before, [
      // Over the view there is no room
      { do: 'add_node', sheet: 'Main', type: 'monitor.hex', at: { x: 1060, y: -400 } },
      { do: 'add_node', sheet: 'Main', type: 'monitor.check', as: 'c' },
      { do: 'connect', sheet: 'Main', from: 'hex', to: 'c' },
    ]);
    expect(structuredContent.error).toBeUndefined();
    expect(structuredContent).not.toHaveProperty('behind');
    expect(structuredContent).not.toHaveProperty('over');
    // The nearest free place is past the view, and the wire would pass behind all of it
    expect(sheetOf(manifest, 'Main').nodes[4].x).toBeLessThan(1460);
  });
});

describe('a node’s size', () => {
  interface Sized {
    exactHeights?: string[];
    nodes: { id: string; height?: number }[];
  }
  const VIEW = { do: 'add_node', sheet: 'Metadata', type: 'monitor.hex', as: 'v' };

  it('is given where the node is added, and later, one side on its own too', async () => {
    const { manifest, structuredContent } = await edit(twoSheets(), [
      { ...VIEW, at: { x: 700, y: 0 }, width: 900, height: 500 },
      { do: 'resize_node', node: 'v', height: 640 },
      { do: 'resize_node', node: 'Metadata/Meta', width: 800 },
    ]);
    const [meta, view] = sheetOf(manifest, 'Metadata').nodes;
    expect(view).toMatchObject({ width: 900, height: 640 });
    expect(meta).toMatchObject({ width: 800 });
    // The Input is wider than the 700 the view stands at now
    expect(structuredContent.over).toEqual([
      { node: 'sheet-2/n1', nodes: ['sheet-2/meta'] },
      { node: 'sheet-2/meta', nodes: ['sheet-2/n1'] },
    ]);
  });

  it('of an Input is its field’s exact height; a width alone leaves that to its value', async () => {
    const { manifest } = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'input', as: 'tall', height: 300 },
      { do: 'add_node', sheet: 'Main', type: 'input', as: 'wide', width: 500 },
      { do: 'add_node', sheet: 'Main', type: 'input', as: 'later' },
      { do: 'resize_node', node: 'later', height: 90 },
    ]);
    const sheet = sheetOf(manifest, 'Main') as unknown as Sized;
    const [tall, wide, later] = sheet.nodes.slice(-3);
    expect(sheet.exactHeights).toEqual([tall.id, later.id]);
    expect([tall.height, wide.height, later.height]).toEqual([300, undefined, 90]);
  });

  it.each([
    [[{ ...VIEW, at: { x: 0, y: 0, width: 600 } }], ['at is only a place', 'width goes beside at']],
    [[{ ...VIEW, at: { x: 0, y: 0, z: 1 } }], ['at has no field “z”. Its fields: x, y.']],
    [[{ ...VIEW, at: '0, 0' }], ['at must be an object with x and y.']],
    [[{ ...VIEW, width: 20 }], ['width is at least']],
    [[{ ...VIEW, type: 'hash.sha2.digest', width: 500 }], ['has no size to set']],
    [[VIEW, { do: 'resize_node', node: 'v' }], ['It needs width, height or both.']],
    [[VIEW, { do: 'resize_node', node: 'v', height: 'tall' }], ['height must be a number.']],
  ])('is refused where it can’t be: %j', async (edits, sentences) => {
    const { structuredContent, written } = await edit(twoSheets(), edits);
    for (const sentence of sentences) expect(structuredContent.error?.text).toContain(sentence);
    expect(written).toBeUndefined();
  });
});

describe('a Check’s rules', () => {
  it('are given with their ids, whole and for one node, and a rule read can be given back', async () => {
    const made = await edit(twoSheets(), [
      ...WITH_CHECK,
      { do: 'add_check_rule', node: 'c', rule: RULE },
      {
        do: 'add_check_rule',
        node: 'c',
        rule: {
          what: { input: 'a', prop: 'size' },
          test: 'gt',
          against: { kind: 'typed', text: '2' },
        },
      },
    ]);
    const one = await askOf(made.written, 'describe_document', { node: 'Main/n1' });
    const { rules } = one.structuredContent.node as { rules: Nodes };
    expect(rules).toEqual([
      { id: 'r1', ...RULE },
      {
        id: 'r2',
        what: { input: 'a', prop: 'size' },
        test: 'gt',
        against: { kind: 'typed', text: '2' },
      },
    ]);
    const whole = await askOf(made.written, 'describe_document', { full: true });
    const [main] = whole.structuredContent.sheets as { nodes: Nodes }[];
    expect(main.nodes.find(({ id }) => id === 'n1')?.rules).toEqual(rules);

    const again = await edit(made.manifest, [
      { do: 'add_check_rule', node: 'Main/n1', rule: rules[1], as: 'again' },
    ]);
    expect(again.structuredContent.rules).toEqual({ again: 'r3' });
    const check = sheetOf(again.manifest, 'Main').nodes.find(n => n.id === 'n1');
    expect((check as { rows?: Nodes }).rows?.map(({ id }) => id)).toEqual(['r1', 'r2', 'r3']);
  });

  it.each([
    [{ ...RULE, note: 'x' }, 'rule has no field “note”.'],
    [{ ...RULE, what: { input: 'a', prop: 'value', of: 'b' } }, 'rule.what has no field “of”.'],
    [
      { ...RULE, against: { kind: 'typed', text: 'x', value: 1 } },
      'rule.against has no field “value”.',
    ],
    [
      { ...RULE, against: { kind: 'input', operand: { input: 'b', prop: 'value', at: 1 } } },
      'rule.against.operand has no field “at”.',
    ],
  ])('are refused with a field a rule hasn’t: %j', async (rule, sentence) => {
    const { structuredContent, written } = await edit(twoSheets(), [
      ...WITH_CHECK,
      { do: 'add_check_rule', node: 'c', rule },
    ]);
    expect(structuredContent.error?.text).toContain(sentence);
    expect(written).toBeUndefined();
  });

  it('are made from every example the texts give', async () => {
    installHost({});
    const { properties } = editDocumentTool.inputSchema() as {
      properties: { edits: { description: string } };
    };
    const refused = await edit(twoSheets(), [
      ...WITH_CHECK,
      { do: 'add_check_rule', node: 'c', rule: 'a = b' },
    ]);
    const wrong = await edit(twoSheets(), [
      ...WITH_CHECK,
      { do: 'add_check_rule', node: 'c', rule: { ...RULE, test: 'equals' } },
    ]);
    for (const text of [
      properties.edits.description,
      refused.structuredContent.error?.text ?? '',
      wrong.structuredContent.error?.text ?? '',
    ]) {
      const examples = objectsIn(text);
      expect(examples).toHaveLength(1);
      for (const rule of examples) {
        const { structuredContent } = await edit(twoSheets(), [
          ...WITH_CHECK,
          { do: 'add_check_rule', node: 'c', rule },
        ]);
        expect(structuredContent.error).toBeUndefined();
        expect(structuredContent.rules).toEqual({ 2: 'r1' });
      }
    }
  });

  it.each([
    [
      'a test there isn’t, with those the input’s type has',
      { ...RULE, test: 'equals' },
      'rule.test is one of: eq, ne, contains, starts, ends, empty, utf8.',
    ],
    [
      'a property the input’s type hasn’t',
      { ...RULE, what: { input: 'a', prop: 'bytes' } },
      'rule.what.prop is one of: value, size.',
    ],
    [
      'a test of nothing wired in, with every one',
      { ...RULE, what: { input: 'b', prop: 'value' }, test: 'is' },
      'rule.test is one of: eq, ne, lt, le, gt, ge, within, contains, starts, ends, matches, isNumber, empty, exists, missing, ofType, utf8.',
    ],
    [
      'what it is against, of no kind',
      { ...RULE, against: { input: 'b' } },
      'rule.against.kind is one of: typed, input.',
    ],
    [
      'what it is against, in the form its kind has',
      { ...RULE, against: { kind: 'input', operand: { input: 'b', prop: 'whole' } } },
      'rule.against.operand.prop is one of: value, size, length, count, first, last, item, items, path, matches.',
    ],
  ])('say %s', async (_, rule, sentence) => {
    const { structuredContent, written } = await edit(twoSheets(), [
      ...WITH_CHECK,
      { do: 'add_check_rule', node: 'c', rule },
    ]);
    expect(structuredContent.error?.text).toContain(sentence);
    expect(written).toBeUndefined();
  });
});

describe('what a chain holds', () => {
  /** Hex encode and a Reverse in a chain, used twice */
  async function withChain(nodes = 0) {
    const made = await edit(twoSheets(), [
      { do: 'add_node', sheet: 'Main', type: 'bytes.order.reverse', as: 'r' },
      { do: 'connect', sheet: 'Main', from: 'Data', to: 'r' },
      { do: 'connect', sheet: 'Main', from: 'r', to: 'hex' },
      ...Array.from({ length: nodes }, () => ({
        do: 'add_node',
        sheet: 'Main',
        type: 'encode.hex.encode',
      })),
    ]);
    const ids = sheetOf(made.manifest, 'Main').nodes.flatMap(n => (n.type === 'op' ? [n.id] : []));
    const saved = await askOf(made.written, 'save_chain', {
      revision: sha256(made.written),
      nodes: ids.map(id => `sheet-1/${id}`),
      name: 'Reversed hex',
    });
    expect(saved.structuredContent.error).toBeUndefined();
    const { chain, instance } = saved.structuredContent as { chain: string; instance: string };
    return { bytes: saved.log.written[DOC], chain, instance };
  }

  it('comes with its node: nodes, parameters, wires and its ports', async () => {
    const { bytes, chain, instance } = await withChain();
    const { structuredContent } = await askOf(bytes, 'describe_document', { node: instance });
    expect(structuredContent.node).toMatchObject({ kind: 'chain', chain: { id: chain } });
    const held = structuredContent.chain as {
      nodes: Nodes;
      wires: { from: { node: string }; to: { node: string } }[];
      inputs: { node: string; name: string; type: string }[];
      outputs: { node: string }[];
      name: string;
    };
    expect(held.name).toBe('Reversed hex');
    expect(held.nodes.flatMap(({ op }) => op ?? []).sort()).toEqual([
      'bytes.order.reverse',
      'encode.hex.encode',
    ]);
    expect(held.nodes.find(({ op }) => op === 'encode.hex.encode')?.params).toBeDefined();
    const idOf = (op: string) => held.nodes.find(node => node.op === op)?.id;
    const joined = held.wires.map(({ from, to }) => [from.node, to.node]);
    expect(joined).toContainEqual([held.inputs[0].node, idOf('bytes.order.reverse')]);
    expect(joined).toContainEqual([idOf('encode.hex.encode'), held.outputs[0].node]);
  });

  it('is removed whole by its name or its id once nothing uses it', async () => {
    const { bytes, chain, instance } = await withChain();
    const used = await edit(manifestOf(bytes), [{ do: 'remove_chain', chain: 'Reversed hex' }]);
    expect(used.structuredContent.error?.text).toContain('The chain is used once: Main.');
    expect(used.written).toBeUndefined();
    for (const called of ['Reversed hex', chain]) {
      const removed = await edit(manifestOf(bytes), [
        { do: 'remove_node', sheet: 'Main', node: instance },
        { do: 'remove_chain', chain: called },
      ]);
      expect(removed.structuredContent.error).toBeUndefined();
      expect(removed.manifest.chains).toBeUndefined();
      const after = await edit(removed.manifest, [{ do: 'remove_chain', chain: called }]);
      expect(after.structuredContent.error?.text).toContain('it has no chains');
    }
    const unknown = await edit(manifestOf(bytes), [{ do: 'remove_chain', chain: 'Other' }]);
    expect(unknown.structuredContent.error?.text).toContain('Its chains: “Reversed hex”.');
  });

  it('isn’t removed while another chain uses it, and goes after that one', async () => {
    const { bytes, chain, instance } = await withChain();
    const outer = await askOf(bytes, 'save_chain', {
      revision: sha256(bytes),
      nodes: [instance],
      name: 'Outer',
    });
    const around = (outer.structuredContent as { instance: string }).instance;
    const manifest = manifestOf(outer.log.written[DOC]);
    const gone = { do: 'remove_node', sheet: 'Main', node: around };
    const held = await edit(manifest, [gone, { do: 'remove_chain', chain }]);
    expect(held.structuredContent.error?.text).toContain('The chain is used once: Outer.');
    const both = await edit(manifest, [
      gone,
      { do: 'remove_chain', chain: 'Outer' },
      { do: 'remove_chain', chain },
    ]);
    expect(both.structuredContent.error).toBeUndefined();
    expect(both.manifest.chains).toBeUndefined();
  });

  it('comes once with the whole document, however many nodes use it', async () => {
    const { bytes, chain } = await withChain();
    const twice = await edit(manifestOf(bytes), [
      { do: 'add_node', sheet: 'Metadata', type: 'Reversed hex' },
      { do: 'add_node', sheet: 'Main', type: 'Reversed hex' },
    ]);
    for (const args of [{ full: true }, { full: true, sheets: ['Metadata'] }]) {
      const { structuredContent } = await askOf(twice.written, 'describe_document', args);
      expect((structuredContent.chains as Nodes).map(({ id }) => id)).toEqual([chain]);
    }
    const plain = await askOf(twice.written, 'describe_document', {});
    expect(plain.structuredContent.chains).toBeUndefined();
  });

  it.each([
    ['with its node', (instance: string) => ({ node: instance }), 'chain'],
    ['with its sheet', () => ({ full: true, sheets: ['Main'] }), 'chains'],
  ] as const)('comes in parts %s, each node once', async (_, argsOf, list) => {
    const { bytes, instance } = await withChain(400);
    const found: string[] = [];
    let from: number | undefined = 0;
    let calls = 0;
    for (; from !== undefined && calls < 40; calls++) {
      const { structuredContent } = await askOf(bytes, 'describe_document', {
        ...argsOf(instance),
        from,
      });
      expect(JSON.stringify(structuredContent).length).toBeLessThanOrEqual(REPLY_BUDGET);
      const given = structuredContent[list] as { nodes: Nodes } | { nodes: Nodes }[] | undefined;
      for (const one of given ? [given].flat() : []) found.push(...one.nodes.map(({ id }) => id));
      from = (structuredContent.left as { from?: number } | undefined)?.from;
    }
    expect(calls).toBeGreaterThan(1);
    expect(found.length).toBeGreaterThan(400);
    expect(new Set(found).size).toBe(found.length);
  });
});

describe('nodes named as SHEET/NODE', () => {
  it.each([
    ['arrange_sheet', {}],
    ['save_chain', { name: 'Made' }],
  ])('%s takes them, and the sheet from them', async (tool, more) => {
    const bytes = container(twoSheets());
    const call = (args: object) =>
      askOf(bytes, tool, { revision: sha256(bytes), ...more, ...args });
    for (const args of [
      { nodes: ['sheet-1/hex'] },
      { nodes: ['Main/hex'] },
      { sheet: 'Main', nodes: ['sheet-1/hex'] },
    ])
      expect((await call(args)).structuredContent.error).toBeUndefined();
    const two = await call({ nodes: ['sheet-1/hex', 'sheet-2/meta'] });
    expect(two.structuredContent.error).toMatchObject({
      key: 'mcp.edits.nodesOfTwo',
      text: expect.stringContaining('“sheet-2/meta” isn’t of Main') as string,
    });
    const other = await call({ sheet: 'Metadata', nodes: ['Main/hex'] });
    expect(other.structuredContent.error).toMatchObject({ key: 'mcp.edits.nodeElsewhere' });
  });

  it('arrange_sheet asks for the sheet where nothing says it', async () => {
    const bytes = container(twoSheets());
    const { structuredContent } = await askOf(bytes, 'arrange_sheet', { revision: sha256(bytes) });
    expect(structuredContent.error).toMatchObject({ key: 'mcp.edits.whichSheet' });
  });
});
