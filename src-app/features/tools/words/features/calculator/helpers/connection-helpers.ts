import { numberToAZBase } from '@utils/string';
import { ColorRGBAKey } from '@shared/domain/colors';
import { Point } from '@shared/tools/words/domain/sheet';
import { BitOperations, BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorConnectionPointType,
  CalculatorConnectionId,
  CalculatorConnectionPointSubtype,
  CalculatorNodeMapperTypes,
  CalculatorNodeSelectorTypes,
} from '@shared/tools/words/domain/nodes';
import { AnchorPositioning } from '../types/anchor-positioning';

export interface ConnectionPointDefinition extends AnchorPositioning {
  id: CalculatorConnectionId;
  type: CalculatorConnectionPointType;
  subType?: CalculatorConnectionPointSubtype;
  x: number; // 0-1 relative position, negative positions from opposite edge
  y: number; // 0-1 relative position, negative positions from opposite edge
  dataType?: string;
  bitResolution?: number; // Expected bit resolution (8, 16, 32, 64) for validation
  label?: string; // 'a', 'b', 'c', etc. for inputs/outputs
}

export interface ConnectionPoint extends ConnectionPointDefinition {
  nodeId: string;
  absoluteX: number;
  absoluteY: number;
}

export interface NodeDimensions {
  width: number;
  height: number;
  headerHeight: number;
}

const DEFAULT_NODE_WIDTH = 380;
const DEFAULT_NODE_HEIGHT = 120;
const DEFAULT_HEADER_HEIGHT = 38;
const NUMBER_NODE_WIDTH = 200;
const NUMBER_NODE_HEIGHT = 100;
const NUMBER_HEADER_HEIGHT = 38;

export function getNodeDimensions(node: CalculatorNode): NodeDimensions {
  if (node.type === CalculatorNodeTypes.Number) {
    return {
      width: NUMBER_NODE_WIDTH,
      height: NUMBER_NODE_HEIGHT,
      headerHeight: NUMBER_HEADER_HEIGHT,
    };
  }
  return {
    width: DEFAULT_NODE_WIDTH,
    height: DEFAULT_NODE_HEIGHT,
    headerHeight: DEFAULT_HEADER_HEIGHT,
  };
}

/**
 * Get connection point definitions for a node
 * Uses string identifiers like 'output', 'input-a', 'input-b' instead of numeric indexes
 */
export function getNodeConnectionDefinitions(node: CalculatorNode): ConnectionPointDefinition[] {
  const definitions: ConnectionPointDefinition[] = [];

  // Only operator nodes have inputs
  if (node.type === CalculatorNodeTypes.Operation) {
    definitions.push({
      id: 'output',
      type: 'transmitter',
      x: 1,
      y: 0.5,
      dataType: 'number',
    });

    const operation = node.operation;

    // Unary operations (NOT) have one input
    if (operation === BitOperations.BitwiseNot) {
      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.5,
        dataType: 'number',
        label: 'A',
      });
    }
    // Operations that support dynamic input count (AND, OR, XOR)
    else if (
      operation === BitOperations.BitwiseAnd ||
      operation === BitOperations.BitwiseOr ||
      operation === BitOperations.BitwiseXor
    ) {
      const inputCount = node.inputCount ?? 2; // Default to 2 inputs

      for (let i = 0; i < inputCount; i++) {
        const yPosition = inputCount === 1 ? 0.5 : 0.25 + (i / (inputCount - 1)) * 0.6; // Distribute evenly from 0.2 to 0.8
        const letterId = numberToAZBase(i + 1, { letterCase: 'lower' });

        definitions.push({
          id: `input-${letterId}`,
          type: 'receiver',
          x: 0,
          y: yPosition,
          dataType: 'number',
          label: letterId.toUpperCase(),
        });
      }
    }
    // Binary operations have two inputs
    else {
      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.35,
        dataType: 'number',
        label: 'A',
      });
      definitions.push({
        id: 'input-b',
        type: 'receiver',
        x: 0,
        y: 0.65,
        dataType: 'number',
        label: 'B',
      });
    }
  } else if (node.type === CalculatorNodeTypes.Number) {
    definitions.push({
      id: 'output',
      type: 'transmitter',
      x: 1,
      y: 0.5,
      dataType: 'number',
    });

    definitions.push({
      id: 'mapper-a',
      type: 'transmitter',
      subType: 'mapper',
      x: 1,
      y: 1,
      dataType: 'mapper',
      positionMode: 'anchor',
      anchorId: 'mapper-a-anchor',
      anchorAlign: null,
      anchorVerticalAlign: 'center',
    });
  } else if (node.type === CalculatorNodeTypes.Mapper) {
    if (node.mapType === 'bits') {
      definitions.push({
        id: 'input-mapper',
        type: 'receiver',
        subType: 'mapper',
        x: 0,
        y: 0.5,
        dataType: 'mapper',
      });
    } else if (node.mapType === 'color32') {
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
    }
  } else if (node.type === CalculatorNodeTypes.Selector) {
    // Selector node has one input on the left
    definitions.push({
      id: 'input',
      type: 'receiver',
      x: 0,
      y: 0.5,
      dataType: 'number',
    });

    // Handle ColorRGBA selector fixed outputs
    if (node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA) {
      const rgbaOutputs = [
        { id: 'output-r', label: 'R', y: 0.2 },
        { id: 'output-g', label: 'G', y: 0.4 },
        { id: 'output-b', label: 'B', y: 0.6 },
        { id: 'output-a', label: 'A', y: 0.8 },
      ];

      rgbaOutputs.forEach(output => {
        definitions.push({
          id: output.id,
          type: 'transmitter',
          x: 1,
          y: output.y,
          dataType: 'number',
          bitResolution: 8,
          label: output.label,
          positionMode: 'anchor',
          anchorId: output.id,
          anchorAlign: null,
          anchorVerticalAlign: 'center',
        });
      });

      return definitions;
    }

    // And multiple dynamic outputs on the right based on selected words (IntegerWords selector)
    // Format: output-{wordSize}-{index}
    const outputConnections = Object.keys(node.connections).filter(id => id.startsWith('output-'));

    // Group outputs by word size to distribute them evenly
    const outputsByWordSize = new Map<number, string[]>();
    outputConnections.forEach(id => {
      const parts = id.split('-');
      if (parts.length === 3) {
        const wordSize = parseInt(parts[1], 10);
        if (!outputsByWordSize.has(wordSize)) {
          outputsByWordSize.set(wordSize, []);
        }
        outputsByWordSize.get(wordSize)?.push(id);
      }
    });

    // Calculate Y positions using space-evenly distribution (like CSS)
    // All positions are in relative units (0-1 range)
    const usableHeight = 1; // Use 90% of node height (0.05 to 0.95)
    const startY = 0;

    // Sort by word size (descending) for consistent ordering
    const sortedWordSizes = Array.from(outputsByWordSize.keys()).sort((a, b) => b - a);

    // Collect all outputs in order
    const allOutputs: string[] = [];
    sortedWordSizes.forEach(wordSize => {
      const outputs = outputsByWordSize.get(wordSize) ?? [];
      // Sort outputs by index
      outputs.sort((a, b) => {
        const indexA = parseInt(a.split('-')[2], 10);
        const indexB = parseInt(b.split('-')[2], 10);
        return indexA - indexB;
      });
      allOutputs.push(...outputs);
    });

    // Space-evenly: N dots create N+1 equal gaps (before first, between, after last)
    const numDots = allOutputs.length;
    const gap = usableHeight / (numDots + 1);

    allOutputs.forEach((outputId, index) => {
      const parts = outputId.split('-');
      const wordSize = parseInt(parts[1], 10);
      const wordIndex = parseInt(parts[2], 10);
      const label = `${wordSize}:${wordIndex + 1}`; // One-based label

      // Position: start + gap * (index + 1)
      const y = startY + gap * (index + 1);

      definitions.push({
        id: outputId,
        type: 'transmitter',
        x: 1,
        y: y,
        dataType: 'number',
        bitResolution: wordSize,
        label,
      });
    });
  } else if (node.type === CalculatorNodeTypes.Monitor) {
    definitions.push({
      id: 'input',
      type: 'receiver',
      x: 0,
      y: 0.5,
      dataType: 'number',
    });
  }

  return definitions;
}

export interface DynamicInputCountDefinition {
  supportsDynamicInputs: boolean;
  minInputs: number;
  maxInputs: number;
}

export function getNodeDynamicInputCountDefinitions(
  node: CalculatorNode
): DynamicInputCountDefinition {
  if (node.type === CalculatorNodeTypes.Operation) {
    const operation = node.operation;

    if (
      operation === BitOperations.BitwiseAnd ||
      operation === BitOperations.BitwiseOr ||
      operation === BitOperations.BitwiseXor
    ) {
      return {
        supportsDynamicInputs: true,
        minInputs: 2,
        maxInputs: 6,
      };
    }
  }

  return {
    supportsDynamicInputs: false,
    minInputs: 2,
    maxInputs: 2,
  };
}

export function getDistance(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Generate a curved path between two points for SVG
 * @param from Starting point with absolute coordinates and optional relative position (0-1)
 * @param to Ending point with absolute coordinates and optional relative position (0-1)
 */
export function getCurvedPath(
  from: { x: number; y: number; relativeX?: number },
  to: { x: number; y: number; relativeX?: number },
  options?: { maxControlDistance?: number; controlProportion?: number }
): string {
  const { x: x1, y: y1, relativeX: fromRelX } = from;
  const { x: x2, y: y2, relativeX: toRelX } = to;

  const dx = x2 - x1;
  const distance = Math.abs(dx);
  const proportion = options?.controlProportion ?? 0.5;
  const maxCtrl = options?.maxControlDistance ?? 100;
  const controlDistance = Math.min(distance * proportion, maxCtrl);

  // Determine control point directions based on relative position (0-1)
  // If relativeX is close to 0, point is on LEFT, extend control to LEFT
  // If relativeX is close to 1, point is on RIGHT, extend control to RIGHT
  // Default behavior (no relativeX): assume left-to-right (transmitter on left, receiver on right)

  let cx1: number;
  let cx2: number;

  if (fromRelX !== undefined) {
    // Use position-based anchoring for start point
    cx1 = fromRelX < 0.5 ? x1 - controlDistance : x1 + controlDistance;
  } else {
    // Default: extend to the right
    cx1 = x1 + controlDistance;
  }

  if (toRelX !== undefined) {
    // Use position-based anchoring for end point
    cx2 = toRelX < 0.5 ? x2 - controlDistance : x2 + controlDistance;
  } else {
    // When toRelX is undefined (e.g., mouse position), extend in opposite direction of start point
    // This creates a natural curve without bias toward any specific connection direction
    if (fromRelX !== undefined) {
      // Mirror the start point's direction for natural curve
      cx2 = fromRelX < 0.5 ? x2 + controlDistance : x2 - controlDistance;
    } else {
      // Both undefined - use horizontal position to determine direction
      cx2 = dx < 0 ? x2 + controlDistance : x2 - controlDistance;
    }
  }

  const cy1 = y1;
  const cy2 = y2;

  return `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
}

/**
 * Parse a connection reference string (format: "nodeId:pointId")
 */
export function parseConnectionRef(ref: string): { nodeId: string; pointId: string } | null {
  const parts = ref.split(':');
  if (parts.length !== 2) return null;
  return { nodeId: parts[0], pointId: parts[1] };
}

/**
 * Get all connections as edges (for rendering)
 */
export interface ConnectionEdge {
  fromNodeId: string;
  fromPointId: string;
  toNodeId: string;
  toPointId: string;
}

export function getConnectionEdges(nodes: CalculatorNode[]): ConnectionEdge[] {
  const edges: ConnectionEdge[] = [];

  // Only process receiver-side connections (strings) to avoid duplicates.
  // Each connection is stored on both sides (transmitter array + receiver string),
  // so processing only receivers yields exactly one edge per connection.
  nodes.forEach(node => {
    Object.entries(node.connections).forEach(([pointId, connection]) => {
      if (connection === null || typeof connection !== 'string') return;

      const parsed = parseConnectionRef(connection);
      if (parsed) {
        edges.push({
          fromNodeId: parsed.nodeId,
          fromPointId: parsed.pointId,
          toNodeId: node.id,
          toPointId: pointId,
        });
      }
    });
  });

  return edges;
}

/**
 * Check if a connection would be valid
 */
export function isConnectionValid(
  fromPoint: ConnectionPoint,
  toPoint: ConnectionPoint,
  nodes: CalculatorNode[]
): boolean {
  // Must be transmitter to receiver
  if (fromPoint.type !== 'transmitter' || toPoint.type !== 'receiver') {
    return false;
  }

  // Cannot connect to self
  if (fromPoint.nodeId === toPoint.nodeId) {
    return false;
  }

  // Validate data types match if both are defined
  if (fromPoint.dataType && toPoint.dataType && fromPoint.dataType !== toPoint.dataType) {
    return false;
  }

  // Validate bit resolution matches if defined
  if (fromPoint.bitResolution && toPoint.bitResolution) {
    const fromNode = nodes.find(n => n.id === fromPoint.nodeId);
    if (fromNode && fromNode.type === CalculatorNodeTypes.Number) {
      // For number nodes, check the actual bit resolution
      // For now, we'll use the defined bit resolution
      if (fromPoint.bitResolution !== toPoint.bitResolution) {
        return false;
      }
    }
  }

  // Check for duplicate connections (same from and to node)
  const fromNode = nodes.find(n => n.id === fromPoint.nodeId);
  if (!fromNode) return false;

  const fromConnection = fromNode.connections[fromPoint.id];
  if (Array.isArray(fromConnection)) {
    const targetRef = `${toPoint.nodeId}:${toPoint.id}`;
    if (fromConnection.includes(targetRef)) {
      return false; // Duplicate connection
    }
  }

  // Would close a loop: the receiver already feeds the transmitter
  if (canReachNode(nodes, toPoint.nodeId, fromPoint.nodeId)) {
    return false;
  }

  return true;
}

/**
 * Map of node id -> ids of the nodes its outputs feed (one entry per connection)
 */
function getDownstreamNodeIds(nodes: CalculatorNode[]): Map<string, string[]> {
  const downstream = new Map<string, string[]>();
  for (const edge of getConnectionEdges(nodes)) {
    const targets = downstream.get(edge.fromNodeId);
    if (targets) {
      targets.push(edge.toNodeId);
    } else {
      downstream.set(edge.fromNodeId, [edge.toNodeId]);
    }
  }
  return downstream;
}

/**
 * Whether `toNodeId` can be reached from `fromNodeId` by following existing connections
 * (transmitter -> receiver)
 */
export function canReachNode(nodes: CalculatorNode[], fromNodeId: string, toNodeId: string) {
  const downstream = getDownstreamNodeIds(nodes);
  const visited = new Set<string>([fromNodeId]);
  const stack = [fromNodeId];

  while (stack.length > 0) {
    const nodeId = stack.pop() as string;
    if (nodeId === toNodeId) return true;
    for (const next of downstream.get(nodeId) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
  }

  return false;
}

/**
 * Loop index of every node that is part of a loop (strongly connected components with more than one
 * node, or a node connected to itself). Nodes in the same loop share an index; nodes in no loop are
 * absent.
 */
export function getNodeLoops(nodes: CalculatorNode[]): Map<string, number> {
  const downstream = getDownstreamNodeIds(nodes);
  const indexes = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const loops = new Map<string, number>();
  let nextIndex = 0;
  let loopCount = 0;

  // Strongly connected components (Tarjan); returns the node's low link
  const visit = (nodeId: string): number => {
    const index = nextIndex++;
    let lowLink = index;
    indexes.set(nodeId, index);
    stack.push(nodeId);
    onStack.add(nodeId);

    for (const next of downstream.get(nodeId) ?? []) {
      const nextIndexValue = indexes.get(next);
      if (nextIndexValue === undefined) {
        lowLink = Math.min(lowLink, visit(next));
      } else if (onStack.has(next)) {
        lowLink = Math.min(lowLink, nextIndexValue);
      }
    }

    if (lowLink === index) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop() as string;
        onStack.delete(member);
        component.push(member);
      } while (member !== nodeId);

      const isSelfConnected = downstream.get(nodeId)?.includes(nodeId) ?? false;
      if (component.length > 1 || isSelfConnected) {
        component.forEach(id => loops.set(id, loopCount));
        loopCount++;
      }
    }

    return lowLink;
  };

  for (const id of downstream.keys()) {
    if (!indexes.has(id)) visit(id);
  }

  return loops;
}

/**
 * Whether an Integer Words output (`output-{wordSize}-{index}`) exists for an input of `inputBits`
 */
export function isIntegerWordsOutputValid(pointId: string, inputBits: number): boolean {
  const parts = pointId.split('-');
  if (parts.length !== 3 || parts[0] !== 'output') return false;

  const wordSize = parseInt(parts[1], 10);
  const index = parseInt(parts[2], 10);
  if (isNaN(wordSize) || isNaN(index) || wordSize <= 0 || index < 0) return false;

  return wordSize <= inputBits && index < inputBits / wordSize;
}

/** The Color RGBA selector takes exactly one 32-bit color */
export function isColorRGBAInputWidthValid(inputBits: number): boolean {
  return inputBits === 32;
}

export interface InvalidPortsContext {
  /** Computed value per node (a selector's value is its input value) */
  nodeValues: ReadonlyMap<string, { bits: number } | null>;
  /** Bit resolution per Number node (from computeNodeValues) */
  nodeBitResolutions: Map<string, BitIntResolution>;
  /** Sheets that Number Link nodes can reference, by sheet id */
  references: { has(sheetId: string): boolean };
}

/**
 * Keys ("nodeId::pointId") of every port whose connection can't carry a meaningful value. Computed
 * once per change; drives red dots and red lines (a line is red when its receiver port is in the set).
 *
 * A port is invalid when:
 * - its node's own rules say so (Color32 mapper sources, Integer Words outputs that don't exist for
 *   the input width, a Color RGBA input that isn't 32-bit, a Number Link whose sheet is missing);
 * - it receives a connection that is part of a loop;
 * - it receives from an invalid transmitter port.
 */
export function getInvalidPorts(
  nodes: CalculatorNode[],
  { nodeValues, nodeBitResolutions, references }: InvalidPortsContext
): Set<string> {
  const invalid = new Set<string>();

  for (const node of nodes) {
    for (const def of getNodeConnectionDefinitions(node)) {
      if (isConnectionInvalid(node, def.id, nodes, nodeBitResolutions)) {
        invalid.add(`${node.id}::${def.id}`);
      }
    }

    if (node.type === CalculatorNodeTypes.Number) {
      if (node.refId != null && node.data == null && !references.has(node.refId)) {
        invalid.add(`${node.id}::output`);
        invalid.add(`${node.id}::mapper-a`);
      }
    } else if (node.type === CalculatorNodeTypes.Selector) {
      // Without an input (or with an input that has no value) nothing is in conflict
      const inputBits = node.connections['input'] ? nodeValues.get(node.id)?.bits : undefined;
      if (inputBits === undefined) continue;

      if (node.selectorType === CalculatorNodeSelectorTypes.IntegerWords) {
        for (const pointId of Object.keys(node.connections)) {
          if (pointId.startsWith('output-') && !isIntegerWordsOutputValid(pointId, inputBits)) {
            invalid.add(`${node.id}::${pointId}`);
          }
        }
      } else if (node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA) {
        if (!isColorRGBAInputWidthValid(inputBits)) {
          invalid.add(`${node.id}::input`);
        }
      }
    }
  }

  const edges = getConnectionEdges(nodes);
  const loops = getNodeLoops(nodes);

  for (const edge of edges) {
    const fromLoop = loops.get(edge.fromNodeId);
    const isLoopEdge = fromLoop !== undefined && fromLoop === loops.get(edge.toNodeId);

    if (isLoopEdge || invalid.has(`${edge.fromNodeId}::${edge.fromPointId}`)) {
      invalid.add(`${edge.toNodeId}::${edge.toPointId}`);
    }
  }

  return invalid;
}

/**
 * Generic connection validation that checks if a connection is invalid
 * This is called for each connection point to determine visual styling
 *
 * @param node - The node containing the connection point
 * @param pointId - The connection point ID to check
 * @param nodes - All calculator nodes
 * @param nodeBitResolutions - Optional map of nodeId -> bit resolution (computed via buildNodeBitResolutionMap)
 */
export function isConnectionInvalid(
  node: CalculatorNode,
  pointId: string,
  nodes: CalculatorNode[],
  nodeBitResolutions?: Map<string, BitIntResolution>
): boolean {
  // Color32 mapper specific validation
  if (
    node.type === CalculatorNodeTypes.Mapper &&
    node.mapType === CalculatorNodeMapperTypes.Color32
  ) {
    // If 32-bit color input is connected, connected 8-bit inputs conflict with it
    const has32BitConnection = !!node.connections?.['input-color32'];

    if (has32BitConnection && ['input-r', 'input-g', 'input-b', 'input-a'].includes(pointId)) {
      return !!node.connections?.[pointId];
    }

    // Check bit resolution mismatch
    const connection = node.connections?.[pointId];
    if (connection && typeof connection === 'string') {
      const parsed = parseConnectionRef(connection);
      if (parsed) {
        const sourceNode = nodes.find(n => n.id === parsed.nodeId);
        if (sourceNode && sourceNode.type === CalculatorNodeTypes.Number) {
          // Get expected bit resolution for this connection point
          const expectedBits = pointId === 'input-color32' ? 32 : 8;

          // Get actual source bit resolution
          let sourceBits: BitIntResolution | undefined;

          if (nodeBitResolutions) {
            // Use pre-computed resolution map (optimal path)
            sourceBits = nodeBitResolutions.get(sourceNode.id);
          } else {
            // Fallback: compute inline (less optimal but maintains backward compatibility)
            if (sourceNode.data?.int) {
              sourceBits = sourceNode.data.int.getResolution();
            }
          }

          // If bit resolution doesn't match, mark as invalid
          if (sourceBits !== undefined && sourceBits !== expectedBits) {
            return true;
          }
        }
      }
    }
  }

  // Rules that need computed values (selector widths, loops, missing references) are in
  // getInvalidPorts

  return false;
}

/**
 * Which channels of a Color32 mapper can be edited. A channel is editable only when it has a valid
 * source: a valid C32 connection makes all four editable; without C32 each channel depends on its
 * own input.
 *
 * @param node - The Color32 mapper node
 * @param invalidPorts - Keys ("nodeId::pointId") of ports whose connection is invalid
 */
export function getColor32MapperEditableChannels(
  node: CalculatorNode,
  invalidPorts: ReadonlySet<string>
): Record<ColorRGBAKey, boolean> {
  const isValidSource = (pointId: string) =>
    !!node.connections?.[pointId] && !invalidPorts.has(`${node.id}::${pointId}`);

  if (node.connections?.['input-color32']) {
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

/**
 * Extract the active connection point ID from a hovered point ID string
 * Format: "nodeId::pointId" -> returns pointId if node matches and connection exists
 *
 * @param hoveredPointId - The hovered point ID string (format: "nodeId::pointId")
 * @param node - The node to check against
 * @param options - Optional configuration
 * @param options.checkConnection - Whether to verify the connection exists (default: true)
 * @returns The point ID if valid, null otherwise
 */
export function extractActivePointId(
  hoveredPointId: string | null | undefined,
  node: CalculatorNode,
  options?: { checkConnection?: boolean }
): string | null {
  const checkConnection = options?.checkConnection ?? true;

  if (!hoveredPointId) return null;

  const parts = hoveredPointId.split('::');
  if (parts.length !== 2) return null;

  const [nodeId, pointId] = parts;
  if (nodeId !== node.id) return null;

  // Optionally verify the connection exists
  if (checkConnection && (!node.connections || !node.connections[pointId])) {
    return null;
  }

  return pointId;
}
