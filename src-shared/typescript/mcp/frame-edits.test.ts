/**
 * @jest-environment node
 *
 * An agent's frames, on a sheet of either tool: the same edits, the same answers, and no node or
 * wire moved or changed by one
 */
import { createHash } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';
import { createManifest, parseManifest, serializeManifest } from '../format/bitsmixer';
import { serializeDocument, createNumberSheet } from '../format/words';
import { rectsOverlap } from '../domain/placement';
import { FRAME_BAR_HEIGHT, FRAME_PADDING } from '../domain/frames';
import { CONTAINER, type StandIn } from '../headless/test-host';
import { inputNode, opNode, wire } from '../headless/test-documents';
import { createCalculatorSheet } from '../tools/words/edit/sheets';
import { newNodeOfType } from '../tools/words/node-types/type-ids';
import { callTool } from './test-calls';

interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Frame = Place & { id: string; title?: string; colour: string; nodes: string[] };
interface Node extends Place {
  id: string;
}
interface Sheet {
  id: string;
  nodes: Node[];
  wires: object[];
  frames?: Frame[];
  frameCount?: number;
}
interface Reply {
  frames?: Record<string, Place & { id: string }>;
  places?: Record<string, Place>;
  framesOver?: { frame: string; nodes: string[] }[];
  sheets: Sheet[];
  chains?: { id: string }[];
  revision: string;
}

const encode = (text: string) => new TextEncoder().encode(text);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function container(text: string): Uint8Array {
  const body = encode(text);
  const all = new Uint8Array(CONTAINER.length + body.length);
  all.set(CONTAINER);
  all.set(body, CONTAINER.length);
  return all;
}

/** Three nodes of a sheet “Main”, two of them wired, each far from the others; `more`: its fields */
const bitsMixer = (more: object = {}): Uint8Array => {
  const base = createManifest('doc-test');
  const read = parseManifest(
    JSON.stringify({
      ...base,
      sheets: [
        {
          ...{ ...base.sheets[0], id: 'main', displayName: 'Main' },
          nodes: [
            { ...inputNode('n1', 'src-1'), x: 0, y: 0 },
            { ...opNode('n2', 'encode.hex.encode'), x: 900, y: 500 },
            { ...opNode('n3', 'encode.hex.encode'), x: 2500, y: 2500 },
          ],
          edges: [wire('n1', 'n2')],
          ...more,
        },
      ],
      sources: [
        { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'abc' },
      ],
    })
  );
  if (!read.success) throw new Error(JSON.stringify(read.error));
  return container(serializeManifest(read.manifest));
};

const words = (more: object = {}): Uint8Array => {
  const sheet = {
    ...createCalculatorSheet('main', 'Main'),
    nodes: [
      { ...newNodeOfType('number', { x: 0, y: 0 }, null), id: 'n1' },
      { ...newNodeOfType('operation.bitwise-not', { x: 900, y: 500 }, null), id: 'n2' },
      { ...newNodeOfType('operation.bitwise-not', { x: 2500, y: 2500 }, null), id: 'n3' },
    ],
    edges: [{ from: { node: 'n1', port: 'output' }, to: { node: 'n2', port: 'input-a' } }],
    ...more,
  };
  return encode(
    serializeDocument({ version: 2, sheets: [createNumberSheet('num', 'Num'), sheet] } as never)
  );
};

describe.each([
  { tool: 'bitsmixer', path: '/out/a.bitsmixer.bineye', make: bitsMixer, op: 'encode.hex.encode' },
  { tool: 'words', path: '/out/a.bineye', make: words, op: 'operation.bitwise-not' },
])('an agent’s frames in $tool', ({ path, make, op }) => {
  const host = (bytes: Uint8Array): StandIn => ({
    containers: true,
    otherValues: encode('v'),
    files: { [path]: bytes },
  });
  const described = async (bytes: Uint8Array, more: object = { full: true }) => {
    const args = { document: path, ...more };
    const { reply } = await callTool<Reply>('describe_document', args, host(bytes));
    return reply;
  };
  const sheetIn = async (bytes: Uint8Array) =>
    (await described(bytes)).sheets.find(({ id }) => id === 'main') as Sheet;
  const change = async (bytes: Uint8Array, name: string, args: object) => {
    const all = { document: path, revision: sha256(bytes), ...args };
    const { reply, log } = await callTool<Reply>(name, all, host(bytes));
    return { reply, written: log.written[path] };
  };
  const edit = (bytes: Uint8Array, edits: object[]) =>
    change(bytes, 'edit_document', { edits: edits.map(one => ({ sheet: 'Main', ...one })) });
  const right = ({ x, width }: Place) => x + width;
  const bottom = ({ y, height }: Place) => y + height;
  const around = (boxes: Place[]): Place => {
    const x = Math.min(...boxes.map(b => b.x)) - FRAME_PADDING;
    const y = Math.min(...boxes.map(b => b.y)) - FRAME_PADDING - FRAME_BAR_HEIGHT;
    return {
      ...{ x, y },
      width: Math.max(...boxes.map(right)) + FRAME_PADDING - x,
      height: Math.max(...boxes.map(bottom)) + FRAME_PADDING - y,
    };
  };

  it('are made around nodes or at a place, and described with what is in each', async () => {
    const start = make();
    const { reply, written } = await edit(start, [
      { do: 'add_frame', nodes: ['n1', 'n2'], title: ' First ', as: 'both' },
      { do: 'add_frame', x: 2000, y: 2000, width: 1500, height: 1200, colour: 'c5' },
    ]);
    expect(reply.error).toBeUndefined();
    const before = await sheetIn(start);
    const after = await sheetIn(written);
    const [n1, n2] = before.nodes;
    const place = around([n1, n2]);
    expect(reply.frames).toEqual({
      both: { id: 'main/f1', ...place },
      1: { id: 'main/f2', x: 2000, y: 2000, width: 1500, height: 1200 },
    });
    expect(after.frames).toEqual([
      { id: 'f1', title: 'First', colour: 'c1', ...place, nodes: ['n1', 'n2'] },
      { id: 'f2', colour: 'c5', x: 2000, y: 2000, width: 1500, height: 1200, nodes: ['n3'] },
    ]);
    expect(after.nodes).toEqual(before.nodes);
    expect(after.wires).toEqual(before.wires);
    const brief = (await described(written, {})).sheets.find(({ id }) => id === 'main');
    expect(brief?.frameCount).toBe(2);
    // One sheet alone comes in parts, whose frames are entries of their own
    const [part] = (await described(written, { full: true, sheets: ['Main'] })).sheets;
    expect(part.frames).toEqual(after.frames);
  });

  it('go around nodes of the same call where these end up, and around the frames of those', async () => {
    const { reply, written } = await edit(make(), [
      { do: 'add_node', type: op, as: 'new' },
      { do: 'add_frame', nodes: ['n2', 'new', 'n3'], as: 'outer' },
      { do: 'add_frame', nodes: ['new'], as: 'inner' },
      { do: 'connect', from: 'n2', to: 'new' },
    ]);
    expect(reply.error).toBeUndefined();
    const { nodes } = await sheetIn(written);
    const inner = around([reply.places?.new as Place]);
    expect(reply.frames?.inner).toEqual({ id: 'main/f2', ...inner });
    expect(reply.frames?.outer).toEqual({
      id: 'main/f1',
      ...around([...nodes.filter(({ id }) => id !== 'n1'), inner]),
    });
  });

  it('are changed and removed by id, title or SHEET/FRAME, their nodes left as they are', async () => {
    const frame = { colour: 'c1', x: 0, y: 0, width: 300, height: 200 };
    const start = make({
      frames: [
        { ...frame, id: 'f1', title: 'One' },
        { ...frame, id: 'f2', title: 'Two' },
        { ...frame, id: 'f3' },
      ],
    });
    const before = await sheetIn(start);
    const { reply, written } = await edit(start, [
      { do: 'set_frame', frame: 'One', title: 'Renamed', colour: 'c8' },
      { do: 'set_frame', frame: 'Main/f2', x: 50, width: 400, title: '' },
      { do: 'remove_frame', frame: 'f3' },
      { do: 'add_frame', nodes: ['n1'], as: 'gone' },
      { do: 'remove_frame', frame: 'gone' },
    ]);
    expect(reply.error).toBeUndefined();
    expect(reply.frames).toBeUndefined();
    const after = await sheetIn(written);
    expect(after.frames).toEqual([
      { ...frame, id: 'f1', title: 'Renamed', colour: 'c8', nodes: expect.anything() },
      { ...frame, id: 'f2', x: 50, width: 400, nodes: expect.anything() },
    ]);
    expect(after.nodes).toEqual(before.nodes);
    const fitted = await edit(written, [{ do: 'set_frame', frame: 'f1', nodes: ['n3'] }]);
    const [f1] = (await sheetIn(fitted.written)).frames ?? [];
    expect(f1).toMatchObject({ ...around([before.nodes[2]]), title: 'Renamed', nodes: ['n3'] });
  });

  it('leave free the title of a frame around theirs, which grows', async () => {
    const start = make();
    const outer = await edit(start, [
      { do: 'add_frame', nodes: ['n1', 'n2', 'n3'], title: 'All' },
      { do: 'add_frame', nodes: ['n3'], title: 'Out' },
    ]);
    const both = around((await sheetIn(start)).nodes.slice(0, 2));
    // By its nodes, by its place, and an added one given nodes anew
    for (const edits of [
      [{ do: 'add_frame', nodes: ['n1', 'n2'] }],
      [{ do: 'add_frame', ...both }],
      [
        { do: 'add_frame', nodes: ['n1'], as: 'in' },
        { do: 'set_frame', frame: 'in', nodes: ['n1', 'n2'] },
      ],
    ]) {
      const { reply, written } = await edit(outer.written, edits);
      expect(reply.error).toBeUndefined();
      const { nodes, frames = [] } = await sheetIn(written);
      const [all, out, made] = frames;
      expect(made).toMatchObject(both);
      expect(out.title).toBe('Out');
      expect(all).toMatchObject({ title: 'All', ...around([...nodes, both, out]) });
    }
    // Arranged, they still lie in each other
    const { written } = await edit(outer.written, [{ do: 'add_frame', nodes: ['n1', 'n2'] }]);
    const arranged = await change(written, 'arrange_sheet', { sheet: 'Main' });
    const { nodes, frames = [] } = await sheetIn(arranged.written);
    const [all, out, made] = frames;
    expect(made).toMatchObject(around(nodes.slice(0, 2)));
    expect(all).toMatchObject(around([...nodes, made, out]));
  });

  it('take in no node added without a place, and are named where they lie over others', async () => {
    const framed = await edit(make(), [{ do: 'add_frame', nodes: ['n1', 'n2'], title: 'Wired' }]);
    const { reply, written } = await edit(framed.written, [
      { do: 'add_node', type: op, sheet: 'Main', as: 'new' },
      { do: 'connect', from: 'n1', to: 'new' },
    ]);
    expect(reply.error).toBeUndefined();
    expect(reply.framesOver).toBeUndefined();
    const { frames = [], nodes } = await sheetIn(written);
    const added = nodes.find(({ id }) => !['n1', 'n2', 'n3'].includes(id)) as Node;
    expect(rectsOverlap(frames[0], added)).toBe(false);
    // One put around it may go anywhere: what else it lies over is said
    const around = await edit(framed.written, [
      { do: 'add_node', type: op, sheet: 'Main', as: 'new' },
      { do: 'move_node', node: 'n2', x: 600, y: 0 },
      { do: 'add_frame', nodes: ['n1', 'n3'], as: 'wide' },
    ]);
    expect(around.reply.framesOver).toEqual([{ frame: 'main/f2', nodes: ['main/n2'] }]);
  });

  it('keep their nodes and no others when the sheet is arranged, or are named', async () => {
    const start = await edit(make(), [
      { do: 'add_node', type: op, sheet: 'Main', as: 'n4', at: { x: 900, y: 1200 } },
      { do: 'connect', from: 'n1', to: 'n3' },
      { do: 'connect', from: 'n1', to: 'n4' },
      { do: 'add_frame', nodes: ['n2', 'n4'], title: 'Apart' },
    ]);
    const { reply, written } = await change(start.written, 'arrange_sheet', { sheet: 'Main' });
    expect(reply.framesOver).toBeUndefined();
    const { nodes, frames = [] } = await sheetIn(written);
    const [n1, n2, n3, n4] = nodes;
    expect(frames[0]).toMatchObject(around([n2, n4]));
    for (const other of [n1, n3]) expect(rectsOverlap(frames[0], other)).toBe(false);
    const again = await change(written, 'arrange_sheet', { sheet: 'Main' });
    expect(again.reply).toMatchObject({ moved: 0 });
  });

  it('with room to spare take in no node that is laid out beside their own', async () => {
    const start = await edit(make(), [
      { do: 'move_node', node: 'n1', x: 0, y: 0 },
      { do: 'move_node', node: 'n2', x: 900, y: 500 },
      { do: 'move_node', node: 'n3', x: 2500, y: 2500 },
      { do: 'connect', from: 'n2', to: 'n3' },
      { do: 'add_frame', x: -40, y: -60, width: 1100, height: 500, title: 'Roomy' },
    ]);
    expect((await sheetIn(start.written)).frames?.[0].nodes).toHaveLength(1);
    const { reply, written } = await change(start.written, 'arrange_sheet', { sheet: 'Main' });
    expect(reply.error).toBeUndefined();
    expect(reply.framesOver).toBeUndefined();
    const { nodes, frames = [] } = await sheetIn(written);
    expect(nodes[0]).toMatchObject({ x: 0, y: 0 });
    expect(frames[0]).toMatchObject(around([nodes[0]]));
    const again = await change(written, 'arrange_sheet', { sheet: 'Main' });
    expect(again.reply).toMatchObject({ moved: 0 });
  });

  it('keep a place that isn’t whole when only their look is set', async () => {
    const frame = { id: 'f1', colour: 'c1', x: 0.4, y: -10.6, width: 300.2, height: 200.7 };
    const { written } = await edit(make({ frames: [frame] }), [
      { do: 'set_frame', frame: 'f1', title: 'Named', colour: 'c2' },
    ]);
    const text = new TextDecoder().decode(written);
    const { sheets } = JSON.parse(text.slice(text.indexOf('{'))) as { sheets: Sheet[] };
    const [changed] = sheets.find(({ id }) => id === 'main')?.frames ?? [];
    expect(changed).toEqual({ ...frame, title: 'Named', colour: 'c2' });
  });

  it.each([
    [{ do: 'add_frame' }, 'Give either nodes'],
    [{ do: 'add_frame', x: 1, y: 2, width: 300 }, 'Give either nodes'],
    [{ do: 'add_frame', nodes: ['n1'], x: 5 }, 'Give either nodes'],
    [{ do: 'add_frame', nodes: [] }, 'Give either nodes'],
    [{ do: 'add_frame', nodes: ['nope'] }, 'no node'],
    [{ do: 'add_frame', x: 1, y: 2, width: 300, height: 20 }, 'height is at least 80'],
    [{ do: 'add_frame', nodes: ['n1'], title: 'x'.repeat(201) }, '200 characters'],
    [{ do: 'add_frame', nodes: ['n1'], colour: 'red' }, 'colour is one of: c1, '],
    [{ do: 'add_frame', nodes: ['n1'], at: { x: 1, y: 2 } }, 'no field “at”'],
    [{ do: 'set_frame', title: 'x' }, 'It needs frame'],
    [{ do: 'set_frame', frame: 'f9', title: 'x' }, 'no frame “f9”'],
    [{ do: 'remove_frame', frame: 'Same' }, 'more than one frame'],
  ])('refuse %j', async (one, why) => {
    const frame = { title: 'Same', colour: 'c1', x: 0, y: 0, width: 300, height: 200 };
    const start = make({ frames: ['f1', 'f2'].map(id => ({ ...frame, id })) });
    const { reply, written } = await edit(start, [one]);
    expect(reply.error?.text).toContain(why);
    expect(written).toBeUndefined();
  });

  it('are no more than a sheet can have', async () => {
    const place = { colour: 'c1', x: 0, y: 0, width: 300, height: 200 };
    const frames = Array.from({ length: 500 }, (_, k) => ({ ...place, id: `f${k + 1}` }));
    const { reply } = await edit(make({ frames }), [{ do: 'add_frame', nodes: ['n1'] }]);
    expect(reply.error?.text).toContain('at most 500 frames');
  });

  it('go around their nodes again when the sheet is arranged, and stay when nothing moves', async () => {
    const { written } = await edit(make(), [
      { do: 'add_frame', nodes: ['n1', 'n2'], title: 'Wired' },
      { do: 'add_frame', x: -900, y: -900, width: 200, height: 200, title: 'Empty' },
    ]);
    const { reply, written: arranged } = await change(written, 'arrange_sheet', { sheet: 'Main' });
    expect(reply.error).toBeUndefined();
    const { nodes, frames = [] } = await sheetIn(arranged);
    expect(frames[0]).toMatchObject({ title: 'Wired', ...around(nodes.slice(0, 2)) });
    expect(frames[1]).toMatchObject({ x: -900, y: -900, width: 200, height: 200 });
    // Made larger by hand, it stays so while no node goes elsewhere
    const wide = await edit(arranged, [{ do: 'set_frame', frame: 'Wired', width: 5000 }]);
    const again = await change(wide.written, 'arrange_sheet', { sheet: 'Main' });
    expect(again.reply).toMatchObject({ moved: 0 });
    expect(again.written).toBeUndefined();
  });
});

it('save_chain takes a frame along when all of its nodes go', async () => {
  const document = '/out/a.bitsmixer.bineye';
  const frame = { colour: 'c1', width: 1000, height: 900 };
  const bytes = bitsMixer({
    frames: [
      { ...frame, id: 'f1', title: 'Goes', x: 850, y: 400 },
      { ...frame, id: 'f2', title: 'Stays', x: 2400, y: 2400 },
    ],
  });
  const { reply, log } = await callTool(
    'save_chain',
    { document, revision: sha256(bytes), sheet: 'Main', nodes: ['n2'], name: 'Hex' },
    { containers: true, otherValues: encode('v'), files: { [document]: bytes } }
  );
  expect(reply.error).toBeUndefined();
  const text = new TextDecoder().decode(log.written[document].subarray(CONTAINER.length));
  const { sheets, chains } = JSON.parse(text) as Record<'sheets' | 'chains', object[]>;
  expect(sheets[0]).toMatchObject({ frames: [{ id: 'f2', title: 'Stays' }] });
  expect(JSON.stringify(chains)).toContain('"Goes"');
});
