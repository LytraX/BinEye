/**
 * The Color RGBA Composer's model: ports, values and validity.
 * Spec: docs/en/architecture/sheets/calculator/nodes/COMPOSER.md, Color RGBA Composer.
 */
import { maskInt } from '@shared/format/common/int-value';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge, portKey } from '@features/node-canvas/graph/edges';
import { getInvalidPorts } from '../helpers/connection-helpers';
import { computeNodeValues } from '../hooks/use-node-values';
import { colorMonitorColor } from './monitor-color/model';
import { colorRGBAComposerModel, ColorRGBAComposerNode } from './composer-color-rgba/model';

function composer(): ColorRGBAComposerNode {
  return { ...colorRGBAComposerModel.create({ x: 0, y: 0 }), id: 'comp' };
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

type Channel = 'r' | 'g' | 'b' | 'a';

/** The composer's output and invalid ports, each channel fed by a Number (or nothing) */
function evaluate(channels: Partial<Record<Channel, [bigint, BitIntResolution]>>) {
  const nodes: CalculatorNode[] = [composer()];
  const edges: Edge[] = [];
  for (const [channel, [value, bits]] of Object.entries(channels)) {
    nodes.push(number(channel, value, bits));
    edges.push({
      from: { node: channel, port: 'output' },
      to: { node: 'comp', port: `input-${channel}` },
    });
  }
  const { ports, bitResolutionMap } = computeNodeValues(nodes, edges, new Map());
  const invalid = getInvalidPorts(nodes, edges, {
    portValues: ports,
    nodeBitResolutions: bitResolutionMap,
    references: new Map(),
  });
  return {
    output: colorRGBAComposerModel.value(composer(), ports.get('comp')),
    invalid: [...invalid].sort(),
  };
}

describe('Color RGBA Composer: ports', () => {
  it('R, G, B, A inputs on the left, anchored to their rows, and a 32-bit output', () => {
    const ports = colorRGBAComposerModel.ports(composer());
    expect(ports.map(({ id, type, x, label }) => ({ id, type, x, label }))).toEqual([
      { id: 'input-r', type: 'receiver', x: 0, label: 'R' },
      { id: 'input-g', type: 'receiver', x: 0, label: 'G' },
      { id: 'input-b', type: 'receiver', x: 0, label: 'B' },
      { id: 'input-a', type: 'receiver', x: 0, label: 'A' },
      { id: 'output', type: 'transmitter', x: 1, label: undefined },
    ]);
    for (const port of ports.slice(0, 4)) {
      expect(port).toMatchObject({ positionMode: 'anchor', anchorId: port.id });
    }
  });
});

describe('Color RGBA Composer: value', () => {
  it('R is the low byte: the Color monitor shows #78563412', () => {
    const { output, invalid } = evaluate({
      r: [0x78n, 8],
      g: [0x56n, 8],
      b: [0x34n, 8],
      a: [0x12n, 8],
    });
    expect(output).toEqual({ value: 0x12345678n, bits: 32, signed: false });
    expect(invalid).toEqual([]);
    // #RRGGBBAA
    expect(colorMonitorColor(output)).toMatchObject({ r: 0x78, g: 0x56, b: 0x34, a: 0x12 });
  });

  it('an unconnected channel is 0, alpha included', () => {
    expect(evaluate({ r: [0x78n, 8], g: [0x56n, 8], b: [0x34n, 8] }).output).toEqual({
      value: 0x00345678n,
      bits: 32,
      signed: false,
    });
  });

  it('has no value with no channel connected', () => {
    expect(evaluate({})).toEqual({ output: null, invalid: [] });
  });

  it('a 16-bit channel is red and the composer has no value; an 8-bit one restores it', () => {
    const wide = evaluate({ r: [0x78n, 8], g: [0x56n, 16] });
    expect(wide.output).toBeNull();
    expect(wide.invalid).toEqual([portKey({ node: 'comp', port: 'input-g' })]);

    expect(evaluate({ r: [0x78n, 8], g: [0x56n, 8] })).toEqual({
      output: { value: 0x5678n, bits: 32, signed: false },
      invalid: [],
    });
  });
});
