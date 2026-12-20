import { nanoid } from 'nanoid';
import { BitInt } from '@shared/tools/words/bitint';
import type { ColorRGBAKey } from '@shared/domain/colors';
import { BitIntResolution } from '@shared/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import { Edge, edgeTo, portKey } from '@shared/domain/edges';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { ComputedValue, PortValues } from '@shared/tools/words/node-values';
import { hasUnknownKind } from '@shared/format/words';
import type { NodeKindModel } from '../model-types';

export type Color32MapperNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Mapper }
> & { mapType: typeof CalculatorNodeMapperTypes.Color32 };

/** Receiver port of each Color32 mapper channel (R = bits 0-7 ... A = bits 24-31) */
export const COLOR32_MAPPER_CHANNEL_INPUTS: Record<ColorRGBAKey, string> = {
  r: 'input-r',
  g: 'input-g',
  b: 'input-b',
  a: 'input-a',
};

/**
 * The 32-bit color a Color32 mapper shows, from the values at its receivers (connected receivers
 * only, as computeNodeValues gives them). The mapper's node value, so the UI and export agree.
 *
 * - C32 connected: the source's value when it is exactly 32-bit, otherwise `null` (the channels
 *   conflict with C32 and are ignored).
 * - Otherwise: composed from the channel sources that are exactly 8-bit; missing (or invalid)
 *   channels are 0. With no valid channel source the mapper has no value (`null`).
 */
export function computeColor32MapperValue(inputs: PortValues): ComputedValue {
  if (inputs.has('input-color32')) {
    const source = inputs.get('input-color32');
    return source && source.bits === 32 ? { value: source.value, bits: 32, signed: false } : null;
  }

  const color = { r: 0, g: 0, b: 0, a: 0 };
  let hasSource = false;

  for (const key of Object.keys(COLOR32_MAPPER_CHANNEL_INPUTS) as ColorRGBAKey[]) {
    const source = inputs.get(COLOR32_MAPPER_CHANNEL_INPUTS[key]);
    if (source && source.bits === 8) {
      color[key] = Number(source.value & 0xffn);
      hasSource = true;
    }
  }

  return hasSource
    ? { value: BitInt.fromRBGAColor(color).getValue(), bits: 32, signed: false }
    : null;
}

/**
 * Whether the connection at one of a Color32 mapper's receivers is invalid: a channel input
 * while C32 is connected, or a Number source whose width isn't the port's (32 for C32, 8 for a
 * channel).
 *
 * @param node - The Color32 mapper
 * @param pointId - The receiver port to check
 * @param nodes - All calculator nodes
 * @param edges - The sheet's edges, each from its input's real source (`sourceEdges`)
 * @param nodeBitResolutions - Optional map of nodeId -> bit resolution (from computeNodeValues)
 */
export function isColor32InputInvalid(
  node: CalculatorNode,
  pointId: string,
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  nodeBitResolutions?: Map<string, BitIntResolution>
): boolean {
  const sourceOf = (port: string) => edgeTo(edges, { node: node.id, port })?.from;

  // If 32-bit color input is connected, connected 8-bit inputs conflict with it
  if (sourceOf('input-color32') && ['input-r', 'input-g', 'input-b', 'input-a'].includes(pointId)) {
    return !!sourceOf(pointId);
  }

  // Check bit resolution mismatch
  const source = sourceOf(pointId);
  const sourceNode = source && nodes.find(n => n.id === source.node);
  if (sourceNode?.type === CalculatorNodeTypes.Number && !hasUnknownKind(sourceNode)) {
    // Get expected bit resolution for this connection point
    const expectedBits = pointId === 'input-color32' ? 32 : 8;

    // Actual source bit resolution: pre-computed when given, otherwise from the node's value
    const sourceBits: BitIntResolution | undefined = nodeBitResolutions
      ? nodeBitResolutions.get(sourceNode.id)
      : sourceNode.refId === null
        ? sourceNode.intResolution
        : undefined;

    // If bit resolution doesn't match, mark as invalid
    if (sourceBits !== undefined && sourceBits !== expectedBits) {
      return true;
    }
  }

  return false;
}

/**
 * Which channels of a Color32 mapper can be edited. A channel is editable only when it has a valid
 * source: a valid C32 connection makes all four editable; without C32 each channel depends on its
 * own input.
 *
 * @param node - The Color32 mapper node
 * @param edges - The sheet's edges, each from its input's real source (`sourceEdges`)
 * @param invalidPorts - Keys (`portKey`) of ports whose connection is invalid
 */
export function getColor32MapperEditableChannels(
  node: CalculatorNode,
  edges: readonly Edge[],
  invalidPorts: ReadonlySet<string>
): Record<ColorRGBAKey, boolean> {
  const isConnected = (port: string) => !!edgeTo(edges, { node: node.id, port });
  const isValidSource = (port: string) =>
    isConnected(port) && !invalidPorts.has(portKey({ node: node.id, port }));

  if (isConnected('input-color32')) {
    const editable = isValidSource('input-color32');
    return { r: editable, g: editable, b: editable, a: editable };
  }

  return {
    r: isValidSource('input-r'),
    g: isValidSource('input-g'),
    b: isValidSource('input-b'),
    a: isValidSource('input-a'),
  };
}

export const color32MapperModel: NodeKindModel<'mapper.color32', Color32MapperNode, void> = {
  kind: 'mapper.color32',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Mapper,
      x,
      y,
      mapType: CalculatorNodeMapperTypes.Color32,
    };
  },

  ports() {
    const definitions: ConnectionPointDefinition[] = [];

    // Color32 mapper has 5 mapper connections on the RIGHT side
    // 32-bit color input (right top)
    definitions.push({
      id: 'input-color32',
      type: 'receiver',
      subType: 'mapper',
      x: 0,
      y: 0.15,
      dataType: 'mapper',
      bitResolution: 32,
      label: 'C32',
    });

    // 8-bit RGBA inputs (right side, below 32-bit)
    const rgbaInputs = [
      { id: 'input-r', label: 'R', y: 0.35 },
      { id: 'input-g', label: 'G', y: 0.5 },
      { id: 'input-b', label: 'B', y: 0.65 },
      { id: 'input-a', label: 'A', y: 0.8 },
    ];

    rgbaInputs.forEach(input => {
      definitions.push({
        id: input.id,
        type: 'receiver',
        subType: 'mapper',
        x: 0,
        y: input.y,
        dataType: 'mapper',
        bitResolution: 8,
        label: input.label,
      });
    });

    return definitions;
  },

  compute() {
    // Mappers only receive
    return [];
  },

  value(_node, ports) {
    return computeColor32MapperValue(ports ?? new Map());
  },

  invalidPorts(node, { nodes, edges, nodeBitResolutions }) {
    return color32MapperModel
      .ports(node)
      .filter(def => isColor32InputInvalid(node, def.id, nodes, edges, nodeBitResolutions))
      .map(def => def.id);
  },

  invalidReason(node, port, { edges, nodeBitResolutions }) {
    const sourceOf = (id: string) => edgeTo(edges, { node: node.id, port: id })?.from;
    if (port !== 'input-color32' && sourceOf('input-color32')) {
      return { key: 'tools.words.nodes.invalid.color32Too' };
    }
    const bits = nodeBitResolutions.get(sourceOf(port)?.node ?? '');
    return bits === undefined
      ? undefined
      : {
          key: 'tools.words.nodes.invalid.wrongWidth',
          values: { needed: port === 'input-color32' ? 32 : 8, bits },
        };
  },
};
