import { CalculatorSheetV2, NodeV2, OperationFlag } from '@shared/format/document';
import { createCalculatorSheet } from './sheets';
import {
  addBitRange,
  addNode,
  connect,
  disconnectPort,
  disconnectReceiver,
  linkNumberNode,
  moveNode,
  nodesById,
  removeBitRange,
  removeNode,
  setBitRange,
  setComposerWords,
  setInputCount,
  setLedMonitorColor,
  setMonitorFormats,
  setNumberNodeFormats,
  setMonitorSigned,
  setNumberNodeValue,
  setOperationAmount,
  setOperationFlags,
  setOperationFormat,
  setOperationRounding,
  setOperationTargetBits,
  setOperationTargetFormat,
  setOperationUnsigned,
  setOperationWrap,
  setSwitchNodeOn,
  setViewport,
  toggleSelection,
  unlinkNumberNode,
} from './calculator-sheet';

const num: NodeV2 = {
  id: 'n',
  type: 'number',
  x: 0,
  y: 0,
  refId: null,
  int: 0xf0n,
  intResolution: 8,
  signMap: {},
};
const link: NodeV2 = { id: 'link', type: 'number', x: 0, y: 100, refId: 'sheetA' };
const and: NodeV2 = {
  id: 'and',
  type: 'operation',
  x: 300,
  y: 0,
  operation: 'bitwise-and',
  inputCount: 3,
};
const words: NodeV2 = {
  id: 'w',
  type: 'selector',
  x: 600,
  y: 0,
  selectorType: 'integer-words',
  selections: [{ bits: 8, index: 0 }],
};
const mon: NodeV2 = {
  id: 'm',
  type: 'monitor',
  x: 900,
  y: 0,
  monitorType: 'number',
  converters: ['A16'],
  signed: false,
};
const opaque = { id: 'x', type: 'composer', x: 1, y: 2, parts: [1] } as NodeV2;

function graph(): CalculatorSheetV2 {
  let sheet = [num, link, and, words, mon, opaque].reduce(
    addNode,
    createCalculatorSheet('c', 'Calculator A')
  );
  sheet = connect(sheet, { node: 'n', port: 'output' }, { node: 'and', port: 'input-a' });
  sheet = connect(sheet, { node: 'link', port: 'output' }, { node: 'and', port: 'input-c' });
  sheet = connect(sheet, { node: 'and', port: 'output' }, { node: 'w', port: 'input' });
  sheet = connect(sheet, { node: 'w', port: 'output-8-0' }, { node: 'm', port: 'input' });
  sheet = connect(sheet, { node: 'n', port: 'output' }, { node: 'x', port: 'input-low' });
  return sheet;
}

const edge = (from: string, fromPort: string, to: string, toPort: string) => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
});

describe('calculator sheet: nodes', () => {
  it('addNode appends; moveNode moves one node and keeps the others', () => {
    const sheet = graph();
    expect(sheet.nodes.map(n => n.id)).toEqual(['n', 'link', 'and', 'w', 'm', 'x']);
    const moved = moveNode(sheet, 'and', 10, 20);
    expect(moved.nodes[2]).toMatchObject({ id: 'and', x: 10, y: 20 });
    expect(moved.nodes[0]).toBe(sheet.nodes[0]);
    expect(moved.edges).toBe(sheet.edges);
    expect(moveNode(sheet, 'and', 300, 0)).toBe(sheet);
    expect(moveNode(sheet, 'nope', 1, 1)).toBe(sheet);
    // Unknown kinds can be moved too, and keep their fields
    expect(moveNode(sheet, 'x', 5, 5).nodes[5]).toEqual({ ...opaque, x: 5, y: 5 });
  });

  it('removeNode removes the node and every edge on either end', () => {
    const sheet = removeNode(graph(), 'and');
    expect(sheet.nodes.map(n => n.id)).toEqual(['n', 'link', 'w', 'm', 'x']);
    expect(sheet.edges).toEqual([
      edge('w', 'output-8-0', 'm', 'input'),
      edge('n', 'output', 'x', 'input-low'),
    ]);
    const unchanged = graph();
    expect(removeNode(unchanged, 'nope')).toBe(unchanged);
  });

  it('nodesById is memoized on the node array', () => {
    const sheet = graph();
    expect(nodesById(sheet).get('w')).toBe(words);
    expect(nodesById(sheet)).toBe(nodesById({ ...sheet }));
    expect(nodesById(moveNode(sheet, 'w', 1, 1))).not.toBe(nodesById(sheet));
  });
});

describe('calculator sheet: edges', () => {
  it('connect replaces the receiver edge; the same edge changes nothing', () => {
    const sheet = graph();
    const replaced = connect(
      sheet,
      { node: 'link', port: 'output' },
      { node: 'and', port: 'input-a' }
    );
    expect(replaced.edges.filter(e => e.to.node === 'and' && e.to.port === 'input-a')).toEqual([
      edge('link', 'output', 'and', 'input-a'),
    ]);
    expect(connect(sheet, { node: 'n', port: 'output' }, { node: 'and', port: 'input-a' })).toBe(
      sheet
    );
  });

  it('disconnectReceiver removes one edge; disconnectPort every edge of a port', () => {
    const sheet = graph();
    expect(disconnectReceiver(sheet, { node: 'and', port: 'input-a' }).edges).toHaveLength(4);
    expect(disconnectReceiver(sheet, { node: 'and', port: 'input-b' })).toBe(sheet);
    const noOutput = disconnectPort(sheet, { node: 'n', port: 'output' });
    expect(noOutput.edges.some(e => e.from.node === 'n')).toBe(false);
    expect(noOutput.edges).toHaveLength(3);
  });

  it('setInputCount drops the edges of the inputs it removes', () => {
    const sheet = setInputCount(graph(), 'and', 2);
    expect(sheet.nodes[2]).toMatchObject({ inputCount: 2 });
    expect(sheet.edges.some(e => e.to.node === 'and' && e.to.port === 'input-c')).toBe(false);
    expect(sheet.edges.some(e => e.to.node === 'and' && e.to.port === 'input-a')).toBe(true);
    expect(setInputCount(sheet, 'and', 2)).toBe(sheet);
    expect(setInputCount(sheet, 'n', 4)).toBe(sheet);
    // Raising it keeps every edge
    expect(setInputCount(sheet, 'and', 6).edges).toBe(sheet.edges);
  });

  it('toggleSelection adds a word, or removes it with its edges', () => {
    const sheet = graph();
    const added = toggleSelection(sheet, 'w', { bits: 32, index: 0 });
    expect(added.nodes[3]).toMatchObject({
      selections: [
        { bits: 8, index: 0 },
        { bits: 32, index: 0 },
      ],
    });
    expect(added.edges).toBe(sheet.edges);
    const removed = toggleSelection(added, 'w', { bits: 8, index: 0 });
    expect(removed.nodes[3]).toMatchObject({ selections: [{ bits: 32, index: 0 }] });
    expect(removed.edges.some(e => e.from.node === 'w')).toBe(false);
    expect(toggleSelection(added, 'm', { bits: 8, index: 0 })).toBe(added);
  });
});

describe('calculator sheet: Bit Range ranges', () => {
  const ranges: NodeV2 = {
    id: 'r',
    type: 'selector',
    x: 600,
    y: 300,
    selectorType: 'bit-range',
    ranges: [
      { id: 'low', start: 0, length: 8 },
      { id: 'high', start: 8, length: 8 },
    ],
  };
  const old: NodeV2 = { id: 'old', type: 'selector', x: 0, y: 0, selectorType: 'bit-range' };

  function rangesSheet(): CalculatorSheetV2 {
    let sheet = [num, ranges, old, mon, { ...mon, id: 'm2' }].reduce(
      addNode,
      createCalculatorSheet('c', 'Calculator A')
    );
    sheet = connect(sheet, { node: 'n', port: 'output' }, { node: 'r', port: 'input' });
    sheet = connect(sheet, { node: 'r', port: 'low' }, { node: 'm', port: 'input' });
    sheet = connect(sheet, { node: 'r', port: 'high' }, { node: 'm2', port: 'input' });
    return sheet;
  }

  const rangesOf = (sheet: CalculatorSheetV2, id = 'r') =>
    (sheet.nodes.find(n => n.id === id) as { ranges?: object[] }).ranges;

  it('addBitRange adds a range after the last one, as long; edges stay', () => {
    const sheet = rangesSheet();
    const added = addBitRange(sheet, 'r', 'new');
    expect(rangesOf(added)).toEqual([
      { id: 'low', start: 0, length: 8 },
      { id: 'high', start: 8, length: 8 },
      { id: 'new', start: 16, length: 8 },
    ]);
    expect(added.edges).toBe(sheet.edges);
    expect(added.nodes[0]).toBe(sheet.nodes[0]);
    // A node without ranges gets its first one, bits 0–7
    expect(rangesOf(addBitRange(sheet, 'old', 'first'), 'old')).toEqual([
      { id: 'first', start: 0, length: 8 },
    ]);
    // Not a Bit Range selector, a taken id, or the input's id: unchanged
    expect(addBitRange(sheet, 'm', 'new')).toBe(sheet);
    expect(addBitRange(sheet, 'r', 'low')).toBe(sheet);
    expect(addBitRange(sheet, 'r', 'input')).toBe(sheet);
  });

  it('setBitRange edits a range within the limits; its edges stay', () => {
    const sheet = rangesSheet();
    const edited = setBitRange(sheet, 'r', 'high', { start: 4 });
    expect(rangesOf(edited)).toEqual([
      { id: 'low', start: 0, length: 8 },
      { id: 'high', start: 4, length: 8 },
    ]);
    expect(edited.edges).toBe(sheet.edges);
    expect(rangesOf(setBitRange(sheet, 'r', 'high', { length: 2000 }))).toContainEqual({
      id: 'high',
      start: 8,
      length: 1016,
    });
    expect(rangesOf(setBitRange(sheet, 'r', 'low', { start: -5, length: 0 }))).toContainEqual({
      id: 'low',
      start: 0,
      length: 1,
    });
  });

  it('an edit that changes nothing keeps every identity', () => {
    const sheet = rangesSheet();
    expect(setBitRange(sheet, 'r', 'high', { start: 8 })).toBe(sheet);
    expect(setBitRange(sheet, 'r', 'high', {})).toBe(sheet);
    // Clamped to what it already is
    expect(setBitRange(sheet, 'r', 'low', { start: -1 })).toBe(sheet);
    expect(setBitRange(sheet, 'r', 'gone', { start: 1 })).toBe(sheet);
    expect(setBitRange(sheet, 'old', 'low', { start: 1 })).toBe(sheet);
    expect(setBitRange(sheet, 'm', 'low', { start: 1 })).toBe(sheet);
    expect(removeBitRange(sheet, 'r', 'gone')).toBe(sheet);
    expect(removeBitRange(sheet, 'old', 'low')).toBe(sheet);
  });

  it('removeBitRange removes the range and its edges; the others keep theirs', () => {
    const sheet = rangesSheet();
    const removed = removeBitRange(sheet, 'r', 'low');
    expect(rangesOf(removed)).toEqual([{ id: 'high', start: 8, length: 8 }]);
    expect(removed.edges).toEqual([
      edge('n', 'output', 'r', 'input'),
      edge('r', 'high', 'm2', 'input'),
    ]);
    // The last range can go too
    expect(rangesOf(removeBitRange(removed, 'r', 'high'))).toEqual([]);
  });
});

describe('calculator sheet: Integer Words Composer words', () => {
  const join: NodeV2 = {
    id: 'j',
    type: 'composer',
    x: 300,
    y: 300,
    composerType: 'integer-words',
    wordBits: 16,
    wordCount: 4,
  };
  // Stored without its fields (2 × 32)
  const old: NodeV2 = { id: 'old', type: 'composer', x: 0, y: 0, composerType: 'integer-words' };
  const rgba: NodeV2 = { id: 'rgba', type: 'composer', x: 0, y: 0, composerType: 'color-rgba' };

  function joinSheet(): CalculatorSheetV2 {
    let sheet = [num, join, old, rgba, mon].reduce(
      addNode,
      createCalculatorSheet('c', 'Calculator A')
    );
    for (const port of ['input-0', 'input-2', 'input-3']) {
      sheet = connect(sheet, { node: 'n', port: 'output' }, { node: 'j', port });
    }
    sheet = connect(sheet, { node: 'j', port: 'output' }, { node: 'm', port: 'input' });
    sheet = connect(sheet, { node: 'n', port: 'output' }, { node: 'old', port: 'input-1' });
    return sheet;
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => sheet.nodes.find(n => n.id === id);

  it('a lower word count removes the edges of the inputs that go; the others stay', () => {
    const sheet = joinSheet();
    const lowered = setComposerWords(sheet, 'j', { wordCount: 2 });
    expect(nodeOf(lowered, 'j')).toEqual({ ...join, wordCount: 2 });
    expect(lowered.edges).toEqual([
      edge('n', 'output', 'j', 'input-0'),
      edge('j', 'output', 'm', 'input'),
      edge('n', 'output', 'old', 'input-1'),
    ]);
    // Raising it adds unconnected inputs and keeps every edge
    expect(setComposerWords(lowered, 'j', { wordCount: 8 }).edges).toBe(lowered.edges);
  });

  it('a word size change keeps every edge', () => {
    const sheet = joinSheet();
    const changed = setComposerWords(sheet, 'j', { wordBits: 64 });
    expect(nodeOf(changed, 'j')).toEqual({ ...join, wordBits: 64 });
    expect(changed.edges).toBe(sheet.edges);
    // Both at once
    const both = setComposerWords(sheet, 'j', { wordBits: 8, wordCount: 8 });
    expect(nodeOf(both, 'j')).toEqual({ ...join, wordBits: 8, wordCount: 8 });
    expect(both.edges).toBe(sheet.edges);
  });

  it('refuses a combination over 1024 bits', () => {
    const sheet = joinSheet();
    expect(setComposerWords(sheet, 'j', { wordBits: 512 })).toBe(sheet);
    expect(setComposerWords(sheet, 'j', { wordBits: 256, wordCount: 8 })).toBe(sheet);
    const eight = setComposerWords(sheet, 'j', { wordBits: 128, wordCount: 8 });
    expect(nodeOf(eight, 'j')).toMatchObject({ wordBits: 128, wordCount: 8 });
    expect(setComposerWords(eight, 'j', { wordBits: 256 })).toBe(eight);
    // An absent field counts as its default: 512-bit words with the default 2 fit, then 4 don't
    const wide = setComposerWords(sheet, 'old', { wordBits: 512 });
    expect(nodeOf(wide, 'old')).toEqual({ ...old, wordBits: 512 });
    expect(setComposerWords(wide, 'old', { wordCount: 4 })).toBe(wide);
  });

  it('an edit that changes nothing keeps every identity', () => {
    const sheet = joinSheet();
    expect(setComposerWords(sheet, 'j', { wordBits: 16 })).toBe(sheet);
    expect(setComposerWords(sheet, 'j', { wordBits: 16, wordCount: 4 })).toBe(sheet);
    expect(setComposerWords(sheet, 'j', {})).toBe(sheet);
    // The stored defaults
    expect(setComposerWords(sheet, 'old', { wordBits: 32, wordCount: 2 })).toBe(sheet);
    // Not an Integer Words Composer
    expect(setComposerWords(sheet, 'rgba', { wordCount: 4 })).toBe(sheet);
    expect(setComposerWords(sheet, 'm', { wordCount: 4 })).toBe(sheet);
    expect(setComposerWords(sheet, 'gone', { wordCount: 4 })).toBe(sheet);
  });

  it('a node stored without its fields gets only the field that changes', () => {
    const sheet = joinSheet();
    const counted = setComposerWords(sheet, 'old', { wordCount: 4 });
    expect(nodeOf(counted, 'old')).toEqual({ ...old, wordCount: 4 });
    expect(counted.edges).toBe(sheet.edges);
    const sized = setComposerWords(sheet, 'old', { wordBits: 16 });
    expect(nodeOf(sized, 'old')).toEqual({ ...old, wordBits: 16 });
    // Setting the other to its default value writes nothing for it
    expect(nodeOf(setComposerWords(sheet, 'old', { wordBits: 32, wordCount: 8 }), 'old')).toEqual({
      ...old,
      wordCount: 8,
    });
    // The other nodes are kept
    expect(nodeOf(counted, 'j')).toBe(nodeOf(sheet, 'j'));
  });
});

describe('calculator sheet: node data', () => {
  it('setNumberNodeValue sets the value masked to the resolution, and the signs', () => {
    const sheet = graph();
    expect(setNumberNodeValue(sheet, 'n', { int: 0x1ffn }).nodes[0]).toMatchObject({
      int: 0xffn,
      intResolution: 8,
    });
    expect(
      setNumberNodeValue(sheet, 'n', { int: 0x1ffn, intResolution: 16, signMap: { '0:16': true } })
        .nodes[0]
    ).toMatchObject({ int: 0x1ffn, intResolution: 16, signMap: { '0:16': true } });
    expect(setNumberNodeValue(sheet, 'n', { int: 0xf0n, signMap: {} })).toBe(sheet);
    // Not on links
    expect(setNumberNodeValue(sheet, 'link', { int: 1n })).toBe(sheet);
  });

  it('linkNumberNode drops the value; unlinkNumberNode gives it one', () => {
    const sheet = graph();
    const linked = linkNumberNode(sheet, 'n', 'sheetB');
    expect(linked.nodes[0]).toEqual({ id: 'n', type: 'number', x: 0, y: 0, refId: 'sheetB' });
    expect(linked.edges).toBe(sheet.edges);
    const unlinked = unlinkNumberNode(sheet, 'link', {
      int: 0x1ffn,
      intResolution: 8,
      signMap: { '0:8': true },
    });
    expect(unlinked.nodes[1]).toEqual({
      id: 'link',
      type: 'number',
      x: 0,
      y: 100,
      refId: null,
      int: 0xffn,
      intResolution: 8,
      signMap: { '0:8': true },
    });
    expect(unlinkNumberNode(sheet, 'n', { int: 0n, intResolution: 8, signMap: {} })).toBe(sheet);
  });

  it("setNumberNodeFormats sets a Number's and a Link's formats; the value edits keep them", () => {
    const sheet = graph();
    const formatted = setNumberNodeFormats(sheet, 'n', ['A16', 'FLOAT']);
    expect(formatted.nodes[0]).toMatchObject({ converters: ['A16', 'FLOAT'] });
    expect(setNumberNodeFormats(formatted, 'n', []).nodes[0]).toMatchObject({ converters: [] });
    // A Link's own formats (fix 1)
    expect(setNumberNodeFormats(sheet, 'link', ['A16']).nodes[1]).toEqual({
      ...sheet.nodes[1],
      converters: ['A16'],
    });
    // Not on other kinds
    expect(setNumberNodeFormats(sheet, 'm', ['A16']).nodes[4]).toBe(sheet.nodes[4]);
    // A value edit keeps the formats
    expect(setNumberNodeValue(formatted, 'n', { int: 0x80n }).nodes[0]).toMatchObject({
      int: 0x80n,
      converters: ['A16', 'FLOAT'],
    });
  });

  it('linking and unlinking keep the formats (fix 1); without them none appear', () => {
    const formatted = setNumberNodeFormats(graph(), 'n', ['A16', 'FLOAT']);
    const linked = linkNumberNode(formatted, 'n', 'sheetB');
    expect(linked.nodes[0]).toEqual({
      id: 'n',
      type: 'number',
      x: 0,
      y: 0,
      refId: 'sheetB',
      converters: ['A16', 'FLOAT'],
    });
    const unlinked = unlinkNumberNode(linked, 'n', { int: 0x80n, intResolution: 8, signMap: {} });
    expect(unlinked.nodes[0]).toMatchObject({
      refId: null,
      int: 0x80n,
      converters: ['A16', 'FLOAT'],
    });
    // Without formats: none after linking or unlinking
    const bare = graph();
    expect(linkNumberNode(bare, 'n', 'sheetB').nodes[0]).not.toHaveProperty('converters');
    expect(
      unlinkNumberNode(bare, 'link', { int: 0n, intResolution: 8, signMap: {} }).nodes[1]
    ).not.toHaveProperty('converters');
  });

  it('setMonitorFormats and setMonitorSigned', () => {
    const sheet = graph();
    expect(setMonitorFormats(sheet, 'm', ['A2']).nodes[4]).toMatchObject({ converters: ['A2'] });
    expect(setMonitorSigned(sheet, 'm', true).nodes[4]).toMatchObject({ signed: true });
    expect(setMonitorSigned(sheet, 'm', false)).toBe(sheet);
    expect(setMonitorSigned(sheet, 'and', true)).toBe(sheet);
  });

  it('setViewport', () => {
    const sheet = graph();
    expect(setViewport(sheet, 2, { x: 3, y: 4 })).toMatchObject({ zoom: 2, pan: { x: 3, y: 4 } });
    expect(setViewport(sheet, 1, { x: 0, y: 0 })).toBe(sheet);
  });
});

describe('calculator sheet: operation flags', () => {
  // Flags are Wrap mode (fix round 2, F8): the fixture nodes start wrapped
  const sum: NodeV2 = { id: 'sum', type: 'operation', x: 0, y: 0, operation: 'add', wrap: true };
  const flagged: NodeV2 = {
    id: 'flg',
    type: 'operation',
    x: 0,
    y: 0,
    operation: 'add',
    wrap: true,
  };
  const mon: NodeV2 = {
    id: 'fm',
    type: 'monitor',
    x: 0,
    y: 0,
    monitorType: 'bits',
    converters: ['A16'],
    signed: false,
  };

  function flagSheet(): CalculatorSheetV2 {
    let sheet = [sum, flagged, mon].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
    // a carry edge that is there before the flag is switched back off
    sheet = setOperationFlags(sheet, 'flg', ['carry'] as const);
    sheet = connect(sheet, { node: 'flg', port: 'carry' }, { node: 'fm', port: 'input' });
    return sheet;
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };
  const carryEdge = (sheet: CalculatorSheetV2) =>
    sheet.edges.filter(e => e.from.node === 'flg' && e.from.port === 'carry');

  it('stores what the operation can raise, in canonical order, deduped', () => {
    const sheet = flagSheet();
    expect(
      nodeOf(setOperationFlags(sheet, 'sum', ['overflow', 'carry', 'carry'] as const), 'sum')
    ).toEqual({ ...sum, flags: ['carry', 'overflow'] });
    // turning a flag on touches no edges
    expect(setOperationFlags(sheet, 'sum', ['carry'] as const).edges).toBe(sheet.edges);
  });

  it('ignores flags the operation cannot raise, and other nodes entirely', () => {
    const sheet = graph();
    // gates raise no flags (T3 gives the shifts theirs)
    expect(setOperationFlags(sheet, 'and', ['carry'] as const)).toBe(sheet);
    // not an operation at all
    expect(setOperationFlags(sheet, 'n', ['carry'] as const)).toBe(sheet);
    // an unknown (opaque) node
    expect(setOperationFlags(sheet, 'x', ['carry'] as const)).toBe(sheet);
    // add cannot borrow, so the request holds nothing raisable
    const fs = flagSheet();
    expect(setOperationFlags(fs, 'sum', ['borrow'] as const)).toBe(fs);
  });

  it('the same list changes nothing; re-ordering normalizes', () => {
    const sheet = setOperationFlags(flagSheet(), 'sum', ['carry', 'overflow'] as const);
    expect(setOperationFlags(sheet, 'sum', ['carry', 'overflow'] as const)).toBe(sheet);
    // a list stored out of order by an older build is rewritten canonically
    const messySheet = setOperationFlags(flagSheet(), 'sum', ['overflow'] as const);
    const messy = {
      ...messySheet,
      nodes: messySheet.nodes.map(n =>
        n.id === 'sum' ? { ...n, flags: ['overflow', 'carry'] as OperationFlag[] } : n
      ),
    };
    expect(nodeOf(setOperationFlags(messy, 'sum', ['overflow', 'carry'] as const), 'sum')).toEqual({
      ...sum,
      flags: ['carry', 'overflow'],
    });
  });

  it('the last flag off drops the field', () => {
    const sheet = setOperationFlags(flagSheet(), 'sum', ['overflow'] as const);
    const cleared = setOperationFlags(sheet, 'sum', []);
    expect('flags' in nodeOf(cleared, 'sum')).toBe(false);
    expect(nodeOf(cleared, 'sum')).toEqual(sum);
  });

  it('a flag that goes off loses its edges, and only its own', () => {
    const sheet = setOperationFlags(flagSheet(), 'flg', ['carry', 'overflow'] as const);
    expect(carryEdge(sheet)).toHaveLength(1);
    const off = setOperationFlags(sheet, 'flg', ['overflow'] as const);
    expect(nodeOf(off, 'flg')).toEqual({ ...flagged, flags: ['overflow'] });
    expect(carryEdge(off)).toHaveLength(0);
    // and the other edges of the sheet survive
    expect(off.edges.filter(e => e.to.node === 'fm')).toHaveLength(0);
  });

  it('clearing a flag that was never a port keeps every edge', () => {
    const base = flagSheet();
    // add cannot borrow, so a stale stored `borrow` on `sum` was never a port
    expect(setOperationFlags(base, 'sum', ['borrow'] as const)).toBe(base);
    const stale = {
      ...base,
      nodes: base.nodes.map(n =>
        n.id === 'sum' ? { ...n, flags: ['borrow'] as OperationFlag[] } : n
      ),
    };
    const cleared = setOperationFlags(stale, 'sum', []);
    expect(nodeOf(cleared, 'sum')).toEqual(sum);
    expect(cleared.edges).toBe(stale.edges);
  });
});

describe('calculator sheet: the Wrap switch (fix round 2, F8)', () => {
  const sum: NodeV2 = { id: 'sum', type: 'operation', x: 0, y: 0, operation: 'add' };
  const mod: NodeV2 = { id: 'rem', type: 'operation', x: 0, y: 100, operation: 'mod' };
  const and: NodeV2 = {
    id: 'and',
    type: 'operation',
    x: 0,
    y: 200,
    operation: 'bitwise-and',
    inputCount: 2,
  };
  const mon: NodeV2 = {
    id: 'fm',
    type: 'monitor',
    x: 0,
    y: 300,
    monitorType: 'bits',
    converters: ['A16'],
    signed: false,
  };

  function wrapSheet(): CalculatorSheetV2 {
    let sheet = [sum, mod, and, mon].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
    // Wrap on, Carry on, and a wire riding the carry port
    sheet = setOperationWrap(sheet, 'sum', true);
    sheet = setOperationFlags(sheet, 'sum', ['carry'] as const);
    sheet = connect(sheet, { node: 'sum', port: 'carry' }, { node: 'fm', port: 'input' });
    return sheet;
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };
  const carryEdge = (sheet: CalculatorSheetV2) =>
    sheet.edges.filter(e => e.from.node === 'sum' && e.from.port === 'carry');

  it('turning Wrap on stores it, and touching nothing else', () => {
    const sheet = wrapSheet();
    expect(nodeOf(sheet, 'sum')).toEqual({ ...sum, wrap: true, flags: ['carry'] });
    expect(carryEdge(sheet)).toHaveLength(1);
    // already on: the very sheet comes back
    expect(setOperationWrap(sheet, 'sum', true)).toBe(sheet);
  });

  it('turning Wrap off drops wrap, the stored flags, and the flag edges', () => {
    const on = wrapSheet();
    const off = setOperationWrap(on, 'sum', false);
    expect(nodeOf(off, 'sum')).toEqual(sum);
    expect('wrap' in nodeOf(off, 'sum')).toBe(false);
    expect('flags' in nodeOf(off, 'sum')).toBe(false);
    expect(carryEdge(off)).toHaveLength(0);
  });

  it('turning Wrap off when it was never on changes nothing', () => {
    const sheet = [sum, mon].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
    expect(setOperationWrap(sheet, 'sum', false)).toBe(sheet);
  });

  it('operations without the switch, other kinds, and missing nodes ignore it', () => {
    const sheet = wrapSheet();
    // mod never exceeds the widest operand: no switch (fix2, F8)
    expect(setOperationWrap(sheet, 'rem', true)).toBe(sheet);
    expect(setOperationWrap(sheet, 'and', true)).toBe(sheet);
    expect(setOperationWrap(sheet, 'fm', true)).toBe(sheet);
    expect(setOperationWrap(sheet, 'missing', true)).toBe(sheet);
  });

  it('Wrap on a Grow node with stale stored flags keeps the sheet coherent', () => {
    // a hand-written file may store flags without wrap; switching Wrap on simply activates them
    const stale = {
      ...wrapSheet(),
      nodes: wrapSheet().nodes.map(n =>
        n.id === 'and' ? { ...n, flags: ['carry'] as OperationFlag[] } : n
      ),
    };
    expect(nodeOf(stale, 'and')).toMatchObject({ flags: ['carry'] });
    // and the gate still refuses the switch
    expect(setOperationWrap(stale, 'and', true)).toBe(stale);
  });
});

describe('calculator sheet: the amount control (task T3)', () => {
  const shift: NodeV2 = { id: 'shl', type: 'operation', x: 0, y: 0, operation: 'shift-left' };
  const rotate: NodeV2 = {
    id: 'rol',
    type: 'operation',
    x: 0,
    y: 100,
    operation: 'rotate-left',
    amount: 1,
  };
  const pop: NodeV2 = { id: 'pop', type: 'operation', x: 0, y: 200, operation: 'popcount' };
  const mon: NodeV2 = {
    id: 'fm',
    type: 'monitor',
    x: 0,
    y: 300,
    monitorType: 'bits',
    converters: ['A16'],
    signed: false,
  };

  function amountSheet(): CalculatorSheetV2 {
    return [shift, rotate, pop, mon].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };

  it('writes the number as given — the clamp is the compute reading it, not the store', () => {
    const sheet = setOperationAmount(amountSheet(), 'shl', 500);
    expect(nodeOf(sheet, 'shl')).toEqual({ ...shift, amount: 500 });
    // 0 and a negative number are storable; a negative amount reads as 0 at compute time
    expect(nodeOf(setOperationAmount(sheet, 'shl', 0), 'shl')).toMatchObject({ amount: 0 });
  });

  it('the same number again returns the very sheet, and a new one replaces the old', () => {
    const sheet = amountSheet();
    expect(setOperationAmount(sheet, 'rol', 1)).toBe(sheet); // already 1
    const next = setOperationAmount(sheet, 'rol', 3);
    expect(nodeOf(next, 'rol')).toMatchObject({ amount: 3 });
    expect(setOperationAmount(next, 'rol', 5)).not.toBe(next);
  });

  it('operations without an amount, other kinds, and missing nodes ignore it', () => {
    const sheet = amountSheet();
    expect(setOperationAmount(sheet, 'pop', 3)).toBe(sheet);
    expect(setOperationAmount(sheet, 'fm', 3)).toBe(sheet);
    expect(setOperationAmount(sheet, 'missing', 3)).toBe(sheet);
  });
});

describe('calculator sheet: the target-width control (task T4)', () => {
  const sext: NodeV2 = { id: 'sext', type: 'operation', x: 0, y: 0, operation: 'sign-extend' };
  const trunc: NodeV2 = {
    id: 'trunc',
    type: 'operation',
    x: 0,
    y: 100,
    operation: 'truncate',
    targetBits: 8,
  };
  const signed: NodeV2 = { id: 'sgn', type: 'operation', x: 0, y: 200, operation: 'as-signed' };

  function targetSheet(): CalculatorSheetV2 {
    return [sext, trunc, signed].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };

  it('sets a target on an unset node and replaces a set one', () => {
    const sheet = setOperationTargetBits(targetSheet(), 'sext', 64);
    expect(nodeOf(sheet, 'sext')).toEqual({ ...sext, targetBits: 64 });
    expect(nodeOf(setOperationTargetBits(sheet, 'trunc', 1024), 'trunc')).toEqual({
      ...trunc,
      targetBits: 1024,
    });
  });

  it('the same width again returns the very sheet', () => {
    const sheet = targetSheet();
    expect(setOperationTargetBits(sheet, 'trunc', 8)).toBe(sheet);
  });

  it('other operations, missing nodes and a width that is not stored are ignored', () => {
    const sheet = targetSheet();
    expect(setOperationTargetBits(sheet, 'sgn', 16)).toBe(sheet);
    expect(setOperationTargetBits(sheet, 'missing', 16)).toBe(sheet);
    // the type allows only stored widths; a cast value is still refused at run time
    expect(setOperationTargetBits(sheet, 'sext', 12 as 16)).toBe(sheet);
  });
});

describe('calculator sheet: the float format and rounding controls (FLOAT_OPERATION.md, T2)', () => {
  const fdiv: NodeV2 = { id: 'fdiv', type: 'operation', x: 0, y: 0, operation: 'float-div' };
  const fneg: NodeV2 = { id: 'fneg', type: 'operation', x: 0, y: 100, operation: 'float-negate' };
  const add: NodeV2 = { id: 'add', type: 'operation', x: 0, y: 200, operation: 'add' };

  function floatSheet(): CalculatorSheetV2 {
    return [fdiv, fneg, add].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };

  it('stores a format, and Auto drops the field', () => {
    const sheet = setOperationFormat(floatSheet(), 'fdiv', 'bfloat16');
    expect(nodeOf(sheet, 'fdiv')).toEqual({ ...fdiv, format: 'bfloat16' });
    expect(nodeOf(setOperationFormat(sheet, 'fdiv', null), 'fdiv')).toEqual(fdiv);
    expect(setOperationFormat(sheet, 'fdiv', 'bfloat16')).toBe(sheet);
    // every float operation has the format control, FNEG included
    expect(nodeOf(setOperationFormat(sheet, 'fneg', 'e4m3'), 'fneg')).toEqual({
      ...fneg,
      format: 'e4m3',
    });
  });

  it('stores a rounding mode, and nearest-even drops the field', () => {
    const sheet = setOperationRounding(floatSheet(), 'fdiv', 'toward-zero');
    expect(nodeOf(sheet, 'fdiv')).toEqual({ ...fdiv, rounding: 'toward-zero' });
    expect(nodeOf(setOperationRounding(sheet, 'fdiv', 'nearest-even'), 'fdiv')).toEqual(fdiv);
    expect(setOperationRounding(sheet, 'fdiv', 'toward-zero')).toBe(sheet);
  });

  it('operations without the control, other kinds and missing nodes ignore it', () => {
    const sheet = floatSheet();
    expect(setOperationFormat(sheet, 'add', 'binary32')).toBe(sheet);
    expect(setOperationRounding(sheet, 'add', 'up')).toBe(sheet);
    // FNEG is exact: no rounding row
    expect(setOperationRounding(sheet, 'fneg', 'up')).toBe(sheet);
    expect(setOperationFormat(sheet, 'missing', 'binary32')).toBe(sheet);
  });

  it('ticks the float flags in OPERATION_FLAGS order, only those the operation can raise', () => {
    const sheet = setOperationFlags(floatSheet(), 'fdiv', [
      'inexact',
      'carry',
      'invalid',
      'divide-by-zero',
    ]);
    expect(nodeOf(sheet, 'fdiv')).toEqual({
      ...fdiv,
      flags: ['invalid', 'divide-by-zero', 'inexact'],
    });
    expect(setOperationFlags(floatSheet(), 'fneg', ['invalid'])).toEqual(floatSheet());
  });
});

describe('calculator sheet: the float conversions’ controls (FLOAT_OPERATION.md, T3)', () => {
  const ftoi: NodeV2 = {
    id: 'ftoi',
    type: 'operation',
    x: 0,
    y: 0,
    operation: 'float-to-int',
    targetBits: 32,
  };
  const fcvt: NodeV2 = {
    id: 'fcvt',
    type: 'operation',
    x: 0,
    y: 100,
    operation: 'float-convert',
    targetFormat: 'binary64',
  };
  const itof: NodeV2 = { id: 'itof', type: 'operation', x: 0, y: 200, operation: 'int-to-float' };
  const feq: NodeV2 = { id: 'feq', type: 'operation', x: 0, y: 300, operation: 'float-equals' };

  function floatSheet(): CalculatorSheetV2 {
    return [ftoi, fcvt, itof, feq].reduce(addNode, createCalculatorSheet('c', 'Calculator A'));
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };

  it('FTOI takes its integer width from the target-width picker, as TRUNC does', () => {
    const sheet = setOperationTargetBits(floatSheet(), 'ftoi', 64);
    expect(nodeOf(sheet, 'ftoi')).toEqual({ ...ftoi, targetBits: 64 });
    expect(setOperationTargetBits(sheet, 'ftoi', 64)).toBe(sheet);
    // the other float operations have no target width
    expect(setOperationTargetBits(sheet, 'fcvt', 64)).toBe(sheet);
  });

  it('FTOI’s "Unsigned result" is stored only when ticked', () => {
    const sheet = setOperationUnsigned(floatSheet(), 'ftoi', true);
    expect(nodeOf(sheet, 'ftoi')).toEqual({ ...ftoi, unsigned: true });
    expect(setOperationUnsigned(sheet, 'ftoi', true)).toBe(sheet);
    expect(nodeOf(setOperationUnsigned(sheet, 'ftoi', false), 'ftoi')).toEqual(ftoi);
    expect(setOperationUnsigned(floatSheet(), 'ftoi', false)).toEqual(floatSheet());
    expect(setOperationUnsigned(floatSheet(), 'fcvt', true)).toEqual(floatSheet());
  });

  it('FCVT’s "To" picker stores the target format; nothing else takes one', () => {
    const sheet = setOperationTargetFormat(floatSheet(), 'fcvt', 'bfloat16');
    expect(nodeOf(sheet, 'fcvt')).toEqual({ ...fcvt, targetFormat: 'bfloat16' });
    expect(setOperationTargetFormat(sheet, 'fcvt', 'bfloat16')).toBe(sheet);
    expect(setOperationTargetFormat(sheet, 'itof', 'binary16')).toBe(sheet);
    expect(setOperationTargetFormat(sheet, 'missing', 'binary16')).toBe(sheet);
  });

  it('ITOF and FCVT round, the compares and FTOI do not; each keeps only the flags it raises', () => {
    const sheet = floatSheet();
    expect(nodeOf(setOperationRounding(sheet, 'itof', 'up'), 'itof')).toEqual({
      ...itof,
      rounding: 'up',
    });
    expect(nodeOf(setOperationRounding(sheet, 'fcvt', 'down'), 'fcvt')).toEqual({
      ...fcvt,
      rounding: 'down',
    });
    expect(setOperationRounding(sheet, 'feq', 'up')).toBe(sheet);
    expect(setOperationRounding(sheet, 'ftoi', 'up')).toBe(sheet);
    expect(
      nodeOf(setOperationFlags(sheet, 'ftoi', ['inexact', 'overflow', 'invalid']), 'ftoi')
    ).toEqual({ ...ftoi, flags: ['invalid', 'inexact'] });
    expect(nodeOf(setOperationFlags(sheet, 'feq', ['inexact', 'invalid']), 'feq')).toEqual({
      ...feq,
      flags: ['invalid'],
    });
    // every float operation has the format control, ITOF's included
    expect(nodeOf(setOperationFormat(sheet, 'itof', 'e5m2'), 'itof')).toEqual({
      ...itof,
      format: 'e5m2',
    });
  });
});

describe('calculator sheet: the Switch and the LED colour (task T5)', () => {
  const toggle: NodeV2 = { id: 'sw', type: 'switch', x: 0, y: 0, on: false };
  const led: NodeV2 = { id: 'led', type: 'monitor', x: 300, y: 0, monitorType: 'led' };
  const red: NodeV2 = { ...led, id: 'red', ledColor: 'red' };

  function ledSheet(): CalculatorSheetV2 {
    const sheet = [toggle, led, red, mon].reduce(
      addNode,
      createCalculatorSheet('c', 'Calculator A')
    );
    return connect(sheet, { node: 'sw', port: 'output' }, { node: 'led', port: 'input' });
  }

  const nodeOf = (sheet: CalculatorSheetV2, id: string) => {
    const node = sheet.nodes.find(n => n.id === id);
    if (node === undefined) throw new Error(`no node ${id} in the sheet`);
    return node;
  };

  it('turns a Switch on and off; its edges stay', () => {
    const on = setSwitchNodeOn(ledSheet(), 'sw', true);
    expect(nodeOf(on, 'sw')).toEqual({ ...toggle, on: true });
    expect(on.edges).toHaveLength(1);
    expect(nodeOf(setSwitchNodeOn(on, 'sw', false), 'sw')).toEqual(toggle);
  });

  it('the same state again, another kind or a missing node returns the very sheet', () => {
    const sheet = ledSheet();
    expect(setSwitchNodeOn(sheet, 'sw', false)).toBe(sheet);
    expect(setSwitchNodeOn(sheet, 'led', true)).toBe(sheet);
    expect(setSwitchNodeOn(sheet, 'missing', true)).toBe(sheet);
  });

  it('sets an LED colour, and green drops the field', () => {
    const sheet = setLedMonitorColor(ledSheet(), 'led', 'amber');
    expect(nodeOf(sheet, 'led')).toEqual({ ...led, ledColor: 'amber' });
    expect(nodeOf(setLedMonitorColor(sheet, 'led', 'green'), 'led')).toEqual(led);
    // a stored colour back to green: the field goes, as on a new LED
    expect(nodeOf(setLedMonitorColor(ledSheet(), 'red', 'green'), 'red')).toEqual({
      ...led,
      id: 'red',
    });
    expect(setLedMonitorColor(sheet, 'led', 'blue').edges).toHaveLength(1);
  });

  it('the same colour, green on a new LED, other monitors and missing nodes return the very sheet', () => {
    const sheet = ledSheet();
    expect(setLedMonitorColor(sheet, 'led', 'green')).toBe(sheet);
    expect(setLedMonitorColor(sheet, 'red', 'red')).toBe(sheet);
    expect(setLedMonitorColor(sheet, 'm', 'red')).toBe(sheet);
    expect(setLedMonitorColor(sheet, 'missing', 'red')).toBe(sheet);
    // the type allows only known colours; a cast value is still refused at run time
    expect(setLedMonitorColor(sheet, 'led', 'white' as 'red')).toBe(sheet);
  });
});
