import { numberToAZBase } from '@utils/string';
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

/**
 * Calculate absolute position for a connection point
 * Supports negative positioning (e.g., x=1 y=-0.25 means right edge, 25% from bottom)
 * Accounts for header being outside BaseNode
 */
export function calculateAbsolutePosition(
  nodeX: number,
  nodeY: number,
  dimensions: NodeDimensions,
  relativeX: number,
  relativeY: number
): Point {
  const { width, height, headerHeight } = dimensions;
  const headerOffset = headerHeight ?? 0;

  // Handle negative positioning (position from opposite edge)
  const effectiveX = relativeX < 0 ? 1 + relativeX : relativeX;
  const effectiveY = relativeY < 0 ? 1 + relativeY : relativeY;
  const totalHeight = height + headerOffset;

  return {
    x: nodeX + (effectiveX - 0.5) * width,
    y: nodeY + (headerOffset + effectiveY * height - totalHeight / 2),
  };
}

export function getAbsoluteConnectionPoint(
  node: CalculatorNode,
  definition: ConnectionPointDefinition,
  dimensions: NodeDimensions
): ConnectionPoint {
  const { x: absoluteX, y: absoluteY } = calculateAbsolutePosition(
    node.x,
    node.y,
    dimensions,
    definition.x,
    definition.y
  );

  return {
    ...definition,
    nodeId: node.id,
    absoluteX,
    absoluteY,
  };
}

export function getNodeConnectionPoints(node: CalculatorNode): ConnectionPoint[] {
  const definitions = getNodeConnectionDefinitions(node);
  const dimensions = getNodeDimensions(node);
  return definitions.map(def => getAbsoluteConnectionPoint(node, def, dimensions));
}

export function getAllConnectionPoints(nodes: CalculatorNode[]): ConnectionPoint[] {
  return nodes.flatMap(node => getNodeConnectionPoints(node));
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
  to: { x: number; y: number; relativeX?: number }
): string {
  const { x: x1, y: y1, relativeX: fromRelX } = from;
  const { x: x2, y: y2, relativeX: toRelX } = to;

  const dx = x2 - x1;
  const distance = Math.abs(dx);
  const controlDistance = Math.min(distance * 0.5, 100);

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

  nodes.forEach(node => {
    Object.entries(node.connections).forEach(([pointId, connection]) => {
      if (connection === null) return;

      if (typeof connection === 'string') {
        // Single connection (receiver)
        const parsed = parseConnectionRef(connection);
        if (parsed) {
          edges.push({
            fromNodeId: parsed.nodeId,
            fromPointId: parsed.pointId,
            toNodeId: node.id,
            toPointId: pointId,
          });
        }
      } else if (Array.isArray(connection)) {
        // Multiple connections (transmitter)
        connection.forEach(ref => {
          const parsed = parseConnectionRef(ref);
          if (parsed) {
            edges.push({
              fromNodeId: node.id,
              fromPointId: pointId,
              toNodeId: parsed.nodeId,
              toPointId: parsed.pointId,
            });
          }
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

  return true;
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
    // If 32-bit color input is connected, all 8-bit inputs are invalid
    const has32BitConnection = !!node.connections?.['input-color32'];

    if (has32BitConnection && ['input-r', 'input-g', 'input-b', 'input-a'].includes(pointId)) {
      return true;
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

  // Add more node type validations here in the future

  return false;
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
