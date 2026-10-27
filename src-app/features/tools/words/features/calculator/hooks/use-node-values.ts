import { useMemo } from 'react';
import { BitOperations, BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
  CalculatorNodeSelectorTypes,
} from '@shared/tools/words/domain/nodes';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import {
  getNodeLoops,
  isColorRGBAInputWidthValid,
  parseConnectionRef,
} from '../helpers/connection-helpers';
import { computeColor32MapperValue } from '../helpers/color32-mapper-value';
import type { BitsSheetReference } from '@/words/stores';

export type ComputedValue = { value: bigint; bits: BitIntResolution } | null;

/** Value of a Number node (atomic, or linked through its sheet reference); `null` for a dead link */
export function getNumberNodeValue(
  node: CalculatorNode,
  sheets: Map<string, BitsSheetReference>
): ComputedValue {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet
      ? { value: referencedSheet.int.getValue(), bits: referencedSheet.int.getResolution() }
      : null;
  }
  if (isBitIntNumberNode(node)) {
    return { value: node.data.int.getValue(), bits: node.data.int.getResolution() };
  }
  return null;
}

/**
 * Whether a Number node's value is signed: its sign map (atomic: the node's, linked: the
 * reference's) marks its top resolution as signed. Values of other node types are unsigned.
 */
export function isNumberNodeSigned(
  node: CalculatorNode | undefined,
  sheets: Map<string, BitsSheetReference>
): boolean {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet?.signMap.getTop(referencedSheet.int.getResolution()) ?? false;
  }
  if (isBitIntNumberNode(node)) {
    return node.data.signMap?.getTop(node.data.int.getResolution()) ?? false;
  }
  return false;
}

type ShiftOperation =
  | typeof BitOperations.ShiftLeft
  | typeof BitOperations.ShiftRight
  | typeof BitOperations.ShiftRightUnsigned;

/**
 * Shift `value` (A, `bits` wide) by `amount` (B's value). The result has A's width.
 *
 * - `<<` and `>>>` are logical shifts within A's width.
 * - `>>` is arithmetic: it fills with A's top bit when A is signed, otherwise it is `>>>`.
 *
 * Amounts >= the width shift everything out (0, or all ones for a negative A with `>>`), so no
 * BigInt wider than A is ever built.
 */
export function shiftValue(
  operation: ShiftOperation,
  value: bigint,
  bits: BitIntResolution,
  amount: bigint,
  signed: boolean
): bigint {
  const width = BigInt(bits);
  const mask = (1n << width) - 1n;
  const a = value & mask;
  const negative =
    operation === BitOperations.ShiftRight && signed && ((a >> (width - 1n)) & 1n) === 1n;

  if (amount >= width) {
    return negative ? mask : 0n;
  }

  switch (operation) {
    case BitOperations.ShiftLeft:
      return (a << amount) & mask;
    case BitOperations.ShiftRightUnsigned:
      return a >> amount;
    case BitOperations.ShiftRight:
      // A negative A fills the vacated top `amount` bits with ones
      return negative ? (a >> amount) | (mask ^ (mask >> amount)) : a >> amount;
  }
}

/** Pure computation — no React dependency. Usable from both hooks and export. */
export function computeNodeValues(
  nodes: CalculatorNode[],
  sheets: Map<string, BitsSheetReference>
): { valueCache: Map<string, ComputedValue>; bitResolutionMap: Map<string, BitIntResolution> } {
  const nodeMap = new Map<string, CalculatorNode>();
  const bitResolutionMap = new Map<string, BitIntResolution>();

  nodes.forEach(node => {
    nodeMap.set(node.id, node);

    // Extract bit resolution for number nodes while we're looping
    if (node.type === CalculatorNodeTypes.Number) {
      if (isReferencedNumberNode(node)) {
        const ref = sheets.get(node.refId);
        if (ref) {
          bitResolutionMap.set(node.id, ref.int.getResolution());
        }
      } else if (isBitIntNumberNode(node)) {
        bitResolutionMap.set(node.id, node.data.int.getResolution());
      }
    }
  });

  const valueCache = new Map<string, ComputedValue>();

  // Nodes in a loop (only possible in documents created before loops were refused) carry no value
  const loops = getNodeLoops(nodes);

  // Helper to extract word value from selector output
  const extractSelectorWord = (
    selectorNode: CalculatorNode,
    pointId: string,
    inputValue: ComputedValue
  ): ComputedValue => {
    if (!inputValue || selectorNode.type !== CalculatorNodeTypes.Selector) {
      return inputValue;
    }

    // Handle ColorRGBA selector outputs
    if (selectorNode.selectorType === CalculatorNodeSelectorTypes.ColorRGBA) {
      if (!isColorRGBAInputWidthValid(inputValue.bits)) {
        return null;
      }

      // Extract RGBA channels from the 32-bit color
      const channelMap: Record<string, number> = {
        'output-r': 0, // bits 0-7
        'output-g': 8, // bits 8-15
        'output-b': 16, // bits 16-23
        'output-a': 24, // bits 24-31
      };

      const startBit = channelMap[pointId];
      if (startBit === undefined) {
        return null;
      }

      try {
        // Extract 8-bit channel value
        const channelMask = 0xffn;
        const channelValue = (inputValue.value >> BigInt(startBit)) & channelMask;

        return {
          value: channelValue,
          bits: 8,
        };
      } catch {
        return null;
      }
    }

    // Handle IntegerWords selector outputs
    // Parse output connection ID: "output-{wordSize}-{index}"
    const parts = pointId.split('-');
    if (parts.length !== 3 || parts[0] !== 'output') {
      return inputValue;
    }

    const wordSize = parseInt(parts[1], 10);
    const index = parseInt(parts[2], 10);

    if (isNaN(wordSize) || isNaN(index)) {
      return inputValue;
    }

    // Extract the word from the input value
    try {
      const startBit = index * wordSize;
      const endBit = startBit + wordSize;

      if (endBit > inputValue.bits) {
        return null; // Word extraction would exceed bit resolution
      }

      // Create a mask for the word
      const wordMask = (1n << BigInt(wordSize)) - 1n;
      const extractedWord = (inputValue.value >> BigInt(startBit)) & wordMask;

      // Selector word sizes are always valid BitIntResolutions (4->8, 8, 16, 32, ...)
      // Only 4-bit (from 8-bit input) needs rounding up to 8
      const validBits: BitIntResolution = wordSize >= 8 ? (wordSize as BitIntResolution) : 8;

      return {
        value: extractedWord,
        bits: validBits,
      };
    } catch {
      return null;
    }
  };

  const calculate = (nodeId: string, visited: Set<string>, pointId?: string): ComputedValue => {
    // Check cache first for non-selector-output requests
    // Selector outputs must not use cache as each pointId extracts a different word
    const node = nodeMap.get(nodeId);
    const isSelectorOutput =
      pointId?.startsWith('output-') && node?.type === CalculatorNodeTypes.Selector;

    if (!isSelectorOutput && valueCache.has(nodeId)) {
      return valueCache.get(nodeId) ?? null;
    }

    if (loops.has(nodeId)) {
      valueCache.set(nodeId, null);
      return null;
    }

    if (visited.has(nodeId)) {
      valueCache.set(nodeId, null);
      return null;
    }

    visited.add(nodeId);

    if (!node) {
      visited.delete(nodeId);
      valueCache.set(nodeId, null);
      return null;
    }

    let computed: ComputedValue = null;

    // If we're asking for a specific output point from a selector, handle specially
    if (isSelectorOutput && pointId) {
      // Get the selector's input value first
      const inputConnection = node.connections['input'];
      if (inputConnection && typeof inputConnection === 'string') {
        const parsed = parseConnectionRef(inputConnection);
        if (parsed) {
          const selectorInput = calculate(parsed.nodeId, visited, parsed.pointId);
          if (selectorInput) {
            // Extract the specific word based on the output pointId
            computed = extractSelectorWord(node, pointId, selectorInput);
          }
        }
      }

      visited.delete(nodeId);
      // Don't cache selector outputs - they have different values per pointId
      return computed;
    }

    if (node.type === CalculatorNodeTypes.Number) {
      computed = getNumberNodeValue(node, sheets);
    } else if (
      node.type === CalculatorNodeTypes.Mapper &&
      node.mapType === CalculatorNodeMapperTypes.Color32
    ) {
      computed = computeColor32MapperValue(node, connectionRef => {
        const parsed = parseConnectionRef(connectionRef);
        return parsed ? calculate(parsed.nodeId, visited, parsed.pointId) : null;
      });
    } else if (node.type === CalculatorNodeTypes.Mapper) {
      // Mapper nodes display the value from their input connection
      const inputConnection = node.connections['input-mapper'];
      if (inputConnection && typeof inputConnection === 'string') {
        const parsed = parseConnectionRef(inputConnection);
        if (parsed) {
          computed = calculate(parsed.nodeId, visited, parsed.pointId);
        }
      }
    } else if (node.type === CalculatorNodeTypes.Selector) {
      // Selector nodes display the value from their input connection
      const inputConnection = node.connections['input'];
      if (inputConnection && typeof inputConnection === 'string') {
        const parsed = parseConnectionRef(inputConnection);
        if (parsed) {
          computed = calculate(parsed.nodeId, visited, parsed.pointId);
        }
      }
    } else if (node.type === CalculatorNodeTypes.Monitor) {
      const inputConnection = node.connections['input'];
      if (inputConnection && typeof inputConnection === 'string') {
        const parsed = parseConnectionRef(inputConnection);
        if (parsed) {
          computed = calculate(parsed.nodeId, visited, parsed.pointId);
        }
      }
    } else if (node.type === CalculatorNodeTypes.Operation) {
      if (node.operation === BitOperations.BitwiseNot) {
        const inputAConnection = node.connections['input-a'];
        if (inputAConnection && typeof inputAConnection === 'string') {
          const parsed = parseConnectionRef(inputAConnection);
          if (parsed) {
            const inputA = calculate(parsed.nodeId, visited, parsed.pointId);
            if (inputA !== null) {
              // Mask to input's bit width to preserve resolution
              const mask = (1n << BigInt(inputA.bits)) - 1n;
              const result = ~inputA.value & mask;
              computed = { value: result, bits: inputA.bits };
            }
          }
        }
      } else if (
        node.operation === BitOperations.BitwiseAnd ||
        node.operation === BitOperations.BitwiseOr ||
        node.operation === BitOperations.BitwiseXor
      ) {
        const inputCount = node.inputCount ?? 2;
        const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
        const inputs: NonNullable<ComputedValue>[] = [];

        for (let i = 0; i < inputCount; i++) {
          const inputConnection = node.connections[`input-${labels[i]}`];
          if (inputConnection && typeof inputConnection === 'string') {
            const parsed = parseConnectionRef(inputConnection);
            if (parsed) {
              const value = calculate(parsed.nodeId, visited, parsed.pointId);
              if (value !== null) {
                inputs.push(value);
              }
            }
          }
        }

        if (inputs.length >= 2) {
          // Use the largest bit width among inputs
          const maxBits = Math.max(...inputs.map(inp => inp.bits)) as BitIntResolution;

          // Safety check
          if (!maxBits || isNaN(maxBits)) {
            computed = null;
          } else {
            let result = inputs[0].value;

            for (let i = 1; i < inputs.length; i++) {
              switch (node.operation) {
                case BitOperations.BitwiseAnd:
                  result = result & inputs[i].value;
                  break;
                case BitOperations.BitwiseOr:
                  result = result | inputs[i].value;
                  break;
                case BitOperations.BitwiseXor:
                  result = result ^ inputs[i].value;
                  break;
              }
            }

            // Mask to max bit width
            const mask = (1n << BigInt(maxBits)) - 1n;
            computed = { value: result & mask, bits: maxBits };
          }
        }
      } else if (
        node.operation === BitOperations.ShiftLeft ||
        node.operation === BitOperations.ShiftRight ||
        node.operation === BitOperations.ShiftRightUnsigned
      ) {
        const inputAConnection = node.connections['input-a'];
        const inputBConnection = node.connections['input-b'];

        let inputA: ComputedValue = null;
        let inputB: ComputedValue = null;
        let inputASigned = false;

        if (inputAConnection && typeof inputAConnection === 'string') {
          const parsed = parseConnectionRef(inputAConnection);
          if (parsed) {
            inputA = calculate(parsed.nodeId, visited, parsed.pointId);
            inputASigned = isNumberNodeSigned(nodeMap.get(parsed.nodeId), sheets);
          }
        }

        if (inputBConnection && typeof inputBConnection === 'string') {
          const parsed = parseConnectionRef(inputBConnection);
          if (parsed) {
            inputB = calculate(parsed.nodeId, visited, parsed.pointId);
          }
        }

        if (inputA !== null && inputB !== null) {
          // The result has the width of the value being shifted (A); B is the shift amount
          computed = {
            value: shiftValue(
              node.operation,
              inputA.value,
              inputA.bits,
              inputB.value,
              inputASigned
            ),
            bits: inputA.bits,
          };
        }
      }
    }

    visited.delete(nodeId);
    valueCache.set(nodeId, computed);
    return computed;
  };

  const visited = new Set<string>();
  nodes.forEach(node => {
    if (!valueCache.has(node.id)) {
      calculate(node.id, visited);
    }
  });

  return { valueCache, bitResolutionMap };
}

export function useNodeValues(
  nodes: CalculatorNode[],
  connectionVersion: number,
  sheets: Map<string, BitsSheetReference>
) {
  return useMemo(
    () => computeNodeValues(nodes, sheets),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, connectionVersion, sheets]
  );
}
