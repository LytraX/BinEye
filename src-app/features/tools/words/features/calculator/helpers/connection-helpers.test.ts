import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { Edge, portKey } from '@features/node-canvas/graph/edges';
import {
  getColor32MapperEditableChannels,
  isColor32InputInvalid,
} from '../node-types/mapper-color32/model';

function numberNode(id: string): CalculatorNode {
  return {
    id,
    x: 0,
    y: 0,
    type: CalculatorNodeTypes.Number,
    refId: null,
    int: 0n,
    intResolution: 8,
    signMap: {},
  };
}

function color32Mapper(): CalculatorNode {
  return {
    id: 'm',
    x: 0,
    y: 0,
    type: CalculatorNodeTypes.Mapper,
    mapType: CalculatorNodeMapperTypes.Color32,
  };
}

/** The mapper's edges, from a map of its receiver ports to "sourceNode:sourcePort" */
function edgesTo(mapper: CalculatorNode, connections: Record<string, string>): Edge[] {
  return Object.entries(connections).map(([port, source]) => {
    const [node, sourcePort] = source.split(':');
    return { from: { node, port: sourcePort }, to: { node: mapper.id, port } };
  });
}

const ports = ['input-color32', 'input-r', 'input-g', 'input-b', 'input-a'];

function invalidPortsOf(
  mapper: CalculatorNode,
  nodes: CalculatorNode[],
  edges: Edge[],
  resolutions: Map<string, BitIntResolution>
) {
  return new Set(
    ports
      .filter(port => isColor32InputInvalid(mapper, port, nodes, edges, resolutions))
      .map(port => portKey({ node: mapper.id, port }))
  );
}

function setup(connections: Record<string, string>, resolutions: Record<string, BitIntResolution>) {
  const mapper = color32Mapper();
  const edges = edgesTo(mapper, connections);
  const nodes = [mapper, ...Object.keys(resolutions).map(numberNode)];
  const invalidPorts = invalidPortsOf(mapper, nodes, edges, new Map(Object.entries(resolutions)));
  return { mapper, edges, invalidPorts };
}

describe('Color32 mapper connection validity', () => {
  it('does not mark unconnected channel inputs invalid when C32 is connected', () => {
    const { invalidPorts } = setup({ 'input-color32': 'n32:output' }, { n32: 32 });
    expect(invalidPorts.size).toBe(0);
  });

  it('marks connected channel inputs invalid when C32 is connected', () => {
    const { invalidPorts } = setup(
      { 'input-color32': 'n32:output', 'input-g': 'n8:mapper-a' },
      { n32: 32, n8: 8 }
    );
    expect([...invalidPorts]).toEqual(['m::input-g']);
  });

  it('marks a C32 source that is not 32-bit invalid', () => {
    const { invalidPorts } = setup({ 'input-color32': 'n64:mapper-a' }, { n64: 64 });
    expect([...invalidPorts]).toEqual(['m::input-color32']);
  });

  it('marks a channel source that is not 8-bit invalid', () => {
    const { invalidPorts } = setup({ 'input-r': 'n16:mapper-a' }, { n16: 16 });
    expect([...invalidPorts]).toEqual(['m::input-r']);
  });
});

describe('getColor32MapperEditableChannels', () => {
  it('locks every channel when nothing is connected', () => {
    const { mapper, edges, invalidPorts } = setup({}, {});
    expect(getColor32MapperEditableChannels(mapper, edges, invalidPorts)).toEqual({
      r: false,
      g: false,
      b: false,
      a: false,
    });
  });

  it('makes all channels editable with a valid 32-bit C32 source', () => {
    const { mapper, edges, invalidPorts } = setup({ 'input-color32': 'n32:mapper-a' }, { n32: 32 });
    expect(getColor32MapperEditableChannels(mapper, edges, invalidPorts)).toEqual({
      r: true,
      g: true,
      b: true,
      a: true,
    });
  });

  it('makes the mapper read-only with a 64-bit C32 source', () => {
    const { mapper, edges, invalidPorts } = setup({ 'input-color32': 'n64:mapper-a' }, { n64: 64 });
    expect(getColor32MapperEditableChannels(mapper, edges, invalidPorts)).toEqual({
      r: false,
      g: false,
      b: false,
      a: false,
    });
  });

  it('follows C32 when channel inputs are also connected', () => {
    const { mapper, edges, invalidPorts } = setup(
      { 'input-color32': 'n32:mapper-a', 'input-r': 'n8:mapper-a' },
      { n32: 32, n8: 8 }
    );
    expect(getColor32MapperEditableChannels(mapper, edges, invalidPorts)).toEqual({
      r: true,
      g: true,
      b: true,
      a: true,
    });
  });

  it('enables only the channels that have a valid 8-bit source', () => {
    const { mapper, edges, invalidPorts } = setup(
      { 'input-g': 'n8:mapper-a', 'input-a': 'n16:mapper-a' },
      { n8: 8, n16: 16 }
    );
    expect(getColor32MapperEditableChannels(mapper, edges, invalidPorts)).toEqual({
      r: false,
      g: true,
      b: false,
      a: false,
    });
  });
});
