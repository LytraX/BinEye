import { useMemo } from 'react';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  BitOperations,
  BitIntResolution,
} from '@shared/tools/words/domain/blocks';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import { parseConnectionRef } from '../helpers/connection-helpers';
import type { BitsSheetReference } from '@/words/stores';

type ComputedValue = { value: bigint; bits: BitIntResolution } | null;

export function useNodeValues(
  nodes: CalculatorNode[],
  connectionVersion: number,
  sheets: Map<string, BitsSheetReference>
) {
  return useMemo(() => {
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

    const calculate = (nodeId: string, visited: Set<string>): ComputedValue => {
      if (valueCache.has(nodeId)) {
        return valueCache.get(nodeId) ?? null;
      }

      if (visited.has(nodeId)) {
        valueCache.set(nodeId, null);
        return null;
      }

      visited.add(nodeId);

      const node = nodeMap.get(nodeId);
      if (!node) {
        visited.delete(nodeId);
        valueCache.set(nodeId, null);
        return null;
      }

      let computed: ComputedValue = null;

      if (node.type === CalculatorNodeTypes.Number) {
        if (isReferencedNumberNode(node)) {
          const referencedSheet = sheets.get(node.refId);
          if (referencedSheet) {
            computed = {
              value: referencedSheet.int.getValue(),
              bits: referencedSheet.int.getResolution(),
            };
          }
        } else if (isBitIntNumberNode(node)) {
          computed = {
            value: node.data.int.getValue(),
            bits: node.data.int.getResolution(),
          };
        }
      } else if (node.type === CalculatorNodeTypes.Mapper) {
        // Mapper nodes display the value from their input connection
        const inputConnection = node.connections['input-mapper'];
        if (inputConnection && typeof inputConnection === 'string') {
          const parsed = parseConnectionRef(inputConnection);
          if (parsed) {
            computed = calculate(parsed.nodeId, visited);
          }
        }
      } else if (node.type === CalculatorNodeTypes.Operation) {
        if (node.operation === BitOperations.BitwiseNot) {
          const inputAConnection = node.connections['input-a'];
          if (inputAConnection && typeof inputAConnection === 'string') {
            const parsed = parseConnectionRef(inputAConnection);
            if (parsed) {
              const inputA = calculate(parsed.nodeId, visited);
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
                const value = calculate(parsed.nodeId, visited);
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
        } else {
          const inputAConnection = node.connections['input-a'];
          const inputBConnection = node.connections['input-b'];

          let inputA: ComputedValue = null;
          let inputB: ComputedValue = null;

          if (inputAConnection && typeof inputAConnection === 'string') {
            const parsed = parseConnectionRef(inputAConnection);
            if (parsed) {
              inputA = calculate(parsed.nodeId, visited);
            }
          }

          if (inputBConnection && typeof inputBConnection === 'string') {
            const parsed = parseConnectionRef(inputBConnection);
            if (parsed) {
              inputB = calculate(parsed.nodeId, visited);
            }
          }

          if (inputA !== null && inputB !== null) {
            // Type narrowing: inputA and inputB are guaranteed non-null here
            const validInputA: NonNullable<ComputedValue> = inputA;
            const validInputB: NonNullable<ComputedValue> = inputB;

            // Use the bit width of the value being shifted (inputA)
            const resultBits = validInputA.bits;
            const mask = (1n << BigInt(resultBits)) - 1n;
            // Convert shift amount to Number (BigInt shift requires Number)
            const shiftAmount = validInputB.value;

            switch (node.operation) {
              case BitOperations.ShiftLeft:
                computed = { value: (validInputA.value << shiftAmount) & mask, bits: resultBits };
                break;
              case BitOperations.ShiftRight:
                // For signed right shift, preserve sign bit within the bit width
                computed = { value: validInputA.value >> shiftAmount, bits: resultBits };
                break;
              case BitOperations.ShiftRightUnsigned: {
                // Unsigned right shift: mask to bit width first, then shift
                const unsigned = validInputA.value & mask;
                computed = { value: unsigned >> shiftAmount, bits: resultBits };
                break;
              }
            }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, connectionVersion, sheets]);
}
