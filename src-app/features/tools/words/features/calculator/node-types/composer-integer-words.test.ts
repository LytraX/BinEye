/**
 * The Integer Words Composer's model: ports, values and validity.
 * Spec: docs/en/architecture/sheets/calculator/nodes/COMPOSER.md, Integer Words Composer.
 */
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge, portKey } from '@features/node-canvas/graph/edges';
import { getInvalidPorts } from '../helpers/connection-helpers';
import { computeNodeValues } from '../hooks/use-node-values';
import { integerWordsComposerModel } from './composer-integer-words/model';
import {
  composerWords,
  composerWordsBodyMinHeight,
  IntegerWordsComposerNode,
  isComposerWordsValid,
} from './composer-integer-words/words';

function composer(words: Partial<IntegerWordsComposerNode> = {}): IntegerWordsComposerNode {
  return { ...integerWordsComposerModel.create({ x: 0, y: 0 }), id: 'comp', ...words };
}

function number(id: string, value: bigint, bits: BitIntResolution): CalculatorNode {
  return {
    id,
    type: 'number',
    x: 0,
    y: 0,
    refId: null,
    int: maskInt(value, bits),
    intResolution: bits,
    signMap: {},
  };
}

/** A node that is connected but sends no value (an unknown kind) */
const opaque = { id: 'opaque', type: 'future', x: 0, y: 0 } as unknown as CalculatorNode;

/**
 * The composer's output and invalid ports; each input `input-<i>` is fed a Number (`[value, bits]`)
 * or the opaque node (`'none'`), or left unconnected
 */
function evaluate(
  node: IntegerWordsComposerNode,
  inputs: Record<number, [bigint, BitIntResolution] | 'none'>
) {
  const nodes: CalculatorNode[] = [node];
  const edges: Edge[] = [];
  for (const [index, input] of Object.entries(inputs)) {
    const source = input === 'none' ? opaque : number(`n${index}`, ...input);
    if (!nodes.includes(source)) nodes.push(source);
    edges.push({
      from: { node: source.id, port: 'output' },
      to: { node: 'comp', port: `input-${index}` },
    });
  }
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edges, new Map());
  const invalid = getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutionMap,
    references: new Map(),
  });
  return {
    output: integerWordsComposerModel.value(node, ports.get('comp')),
    invalid: [...invalid].sort(),
  };
}

const invalidPort = (port: string) => portKey({ node: 'comp', port });

describe('Integer Words Composer: words', () => {
  it('a new node is written with both fields, 2 × 32 bits', () => {
    const node = integerWordsComposerModel.create({ x: 1, y: 2 });
    expect(node).toEqual({
      id: node.id,
      type: 'composer',
      x: 1,
      y: 2,
      composerType: 'integer-words',
      wordBits: 32,
      wordCount: 2,
    });
  });

  it('an absent field reads as its default', () => {
    const stored = { id: 'old', type: 'composer', x: 0, y: 0, composerType: 'integer-words' };
    expect(composerWords(stored as IntegerWordsComposerNode)).toEqual({
      wordBits: 32,
      wordCount: 2,
    });
    expect(composerWords({ ...stored, wordCount: 8 } as IntegerWordsComposerNode)).toEqual({
      wordBits: 32,
      wordCount: 8,
    });
  });

  it('the output is at most 1024 bits', () => {
    expect(isComposerWordsValid({ wordBits: 128, wordCount: 8 })).toBe(true);
    expect(isComposerWordsValid({ wordBits: 512, wordCount: 2 })).toBe(true);
    expect(isComposerWordsValid({ wordBits: 256, wordCount: 8 })).toBe(false);
    expect(isComposerWordsValid({ wordBits: 512, wordCount: 4 })).toBe(false);
  });

  it('the body is 20 px per input, plus one gap', () => {
    expect(composerWordsBodyMinHeight(2)).toBe(60);
    expect(composerWordsBodyMinHeight(8)).toBe(180);
  });
});

describe('Integer Words Composer: ports', () => {
  it('one input per word on the left, input-0 at the top, and the output on the right', () => {
    const ports = integerWordsComposerModel.ports(composer({ wordBits: 16, wordCount: 4 }));
    const rounded = (y: number) => Math.round(y * 100) / 100;
    expect(ports.map(({ id, type, x, y }) => ({ id, type, x, y: rounded(y) }))).toEqual([
      { id: 'input-0', type: 'receiver', x: 0, y: 0.2 },
      { id: 'input-1', type: 'receiver', x: 0, y: 0.4 },
      { id: 'input-2', type: 'receiver', x: 0, y: 0.6 },
      { id: 'input-3', type: 'receiver', x: 0, y: 0.8 },
      { id: 'output', type: 'transmitter', x: 1, y: 0.5 },
    ]);
    expect(ports[4].bitResolution).toBe(64);
  });

  it('labels are the bits in the output; tooltips Lo/Hi for two words', () => {
    const ports = integerWordsComposerModel.ports(composer());
    expect(ports.map(({ label, description }) => ({ label, description }))).toEqual([
      {
        label: '0–31',
        description: { key: 'tools.words.nodes.integerWords.lo', values: { range: '0–31' } },
      },
      {
        label: '32–63',
        description: { key: 'tools.words.nodes.integerWords.hi', values: { range: '32–63' } },
      },
      { label: undefined, description: undefined },
    ]);
    // Two bytes are halves too
    expect(integerWordsComposerModel.ports(composer({ wordBits: 8 }))[1].description).toEqual({
      key: 'tools.words.nodes.integerWords.hi',
      values: { range: '8–15' },
    });
  });

  it('tooltips Byte n for bytes, Word n otherwise, numbered from 1', () => {
    const bytes = integerWordsComposerModel.ports(composer({ wordBits: 8, wordCount: 8 }));
    expect(bytes).toHaveLength(9);
    expect(bytes[2]).toMatchObject({
      label: '16–23',
      description: {
        key: 'tools.words.nodes.integerWords.byte',
        values: { index: 3, range: '16–23' },
      },
    });
    expect(bytes[7].label).toBe('56–63');

    const words = integerWordsComposerModel.ports(composer({ wordBits: 16, wordCount: 4 }));
    expect(words[1]).toMatchObject({
      label: '16–31',
      description: {
        key: 'tools.words.nodes.integerWords.word',
        values: { index: 2, range: '16–31' },
      },
    });
  });
});

describe('Integer Words Composer: value', () => {
  it('2 × 32: 0x9ABCDEF0 and 0x12345678 give 0x123456789ABCDEF0, 64 bits', () => {
    expect(
      evaluate(composer(), {
        0: [0x9abcdef0n, 32],
        1: [0x12345678n, 32],
      })
    ).toEqual({ output: { value: 0x123456789abcdef0n, bits: 64, signed: false }, invalid: [] });
  });

  it('4 × 16 with input-2 unconnected: 0xABCD000012345678', () => {
    expect(
      evaluate(composer({ wordBits: 16, wordCount: 4 }), {
        0: [0x5678n, 16],
        1: [0x1234n, 16],
        3: [0xabcdn, 16],
      }).output
    ).toEqual({ value: 0xabcd000012345678n, bits: 64, signed: false });
  });

  it('2 × 16 fed two 8-bit values zero-extends them: 0x00340012, 32 bits', () => {
    expect(evaluate(composer({ wordBits: 16 }), { 0: [0x12n, 8], 1: [0x34n, 8] }).output).toEqual({
      value: 0x00340012n,
      bits: 32,
      signed: false,
    });
  });

  it('is unsigned: a negative signed source is its bit pattern', () => {
    const node = composer({ wordBits: 8 });
    const negative = { ...number('n0', 0xffn, 8), signMap: { '0:8': true } } as CalculatorNode;
    const edges: Edge[] = [
      { from: { node: 'n0', port: 'output' }, to: { node: 'comp', port: 'input-0' } },
    ];
    const { ports } = computeNodeValues([node, negative], edges, new Map());
    expect(integerWordsComposerModel.value(node, ports.get('comp'))).toEqual({
      value: 0xffn,
      bits: 16,
      signed: false,
    });
  });

  it('has no value with no input connected', () => {
    expect(evaluate(composer(), {})).toEqual({ output: null, invalid: [] });
  });

  it('a connected input without a value gives no value, and is not red', () => {
    expect(evaluate(composer(), { 0: [0x12n, 32], 1: 'none' })).toEqual({
      output: null,
      invalid: [],
    });
  });

  it('an input wider than its word is red and gives no value, whatever number it holds', () => {
    expect(evaluate(composer({ wordBits: 8 }), { 0: [0x12n, 8], 1: [0x34n, 16] })).toEqual({
      output: null,
      invalid: [invalidPort('input-1')],
    });
  });

  it('16-bit words fed two 32-bit values: both red; 32-bit words restore the value', () => {
    const inputs: Record<number, [bigint, BitIntResolution]> = {
      0: [0x9abcdef0n, 32],
      1: [0x12345678n, 32],
    };
    expect(evaluate(composer({ wordBits: 16 }), inputs)).toEqual({
      output: null,
      invalid: [invalidPort('input-0'), invalidPort('input-1')],
    });
    expect(evaluate(composer({ wordBits: 32 }), inputs).output).toEqual({
      value: 0x123456789abcdef0n,
      bits: 64,
      signed: false,
    });
  });

  it('the stored defaults: a node without its fields is 2 × 32', () => {
    const stored = {
      id: 'comp',
      type: 'composer',
      x: 0,
      y: 0,
      composerType: 'integer-words',
    } as IntegerWordsComposerNode;
    expect(evaluate(stored, { 1: [0x1n, 32] }).output).toEqual({
      value: 0x100000000n,
      bits: 64,
      signed: false,
    });
  });
});
