/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';
import { createManifest, parseManifest, serializeManifest } from '../format/bitsmixer';
import type { ManifestDoc } from '../format/bitsmixer/schema';
import { createEmptyDocument, parseDocument, serializeDocument } from '../format/words';
import { main } from '../headless/main';
import { CONTAINER, installHost, type StandIn, type StandInLog } from '../headless/test-host';
import { inputNode, opNode, viewNode, wire } from '../headless/test-documents';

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
    ...given,
    messages: [JSON.stringify(request)],
  });
  await main(['mcp', '--allow-read', '/work', '--allow-write', '/out']);
  const { result } = JSON.parse(log.stdout) as {
    result: {
      isError?: boolean;
      structuredContent: Record<string, unknown> & { error?: { key: string; text: string } };
    };
  };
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
    expect(structuredContent.errors).toEqual(['Main/hex: nothing reaches its input “in”.']);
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
    expect(structuredContent.error?.text).toContain('Edit 1 (add_check_rule)');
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
    const { log } = await ask('create_document', { document: WORDS });
    const read = parseDocument(new TextDecoder().decode(log.written[WORDS]));
    expect(read.success && read.document.sheets.map(s => s.type)).toEqual(['number']);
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

describe('arrange_sheet', () => {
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
  });
});
