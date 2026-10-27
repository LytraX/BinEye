import { useMemo, useCallback } from 'react';
import { ColorRGBAByteIndexBE, ColorRGBAKey } from '@shared/domain/colors';
import { BitInt } from '@shared/data-access/bitint';
import {
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
  CalculatorNode,
} from '@shared/tools/words/domain/nodes';
import { isMapperNode } from '@domain/utils';
import {
  useCalculatorBitsSheetReferences,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import { parseConnectionRef } from '../../helpers/connection-helpers';

export function useColor32MapperHandler({
  node,
  nodes,
  editableChannels,
}: {
  node: CalculatorNode;
  nodes: CalculatorNode[];
  editableChannels: Record<ColorRGBAKey, boolean>;
}) {
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);
  const mapType = isMapperNode(node) ? node.mapType : null;

  // For color32 mapper, determine if we have a 32-bit connection
  const hasColor32Connection = useMemo(() => {
    if (mapType !== CalculatorNodeMapperTypes.Color32) return false;
    return !!node.connections?.['input-color32'];
  }, [mapType, node.connections]);

  // Get all number node values
  const sheets = useCalculatorBitsSheetReferences();
  const nodeValues = useMemo(() => {
    const valueMap = new Map<string, BitInt>();
    nodes.forEach(n => {
      if (n.type === CalculatorNodeTypes.Number) {
        if (n.refId) {
          const ref = sheets.get(n.refId);
          if (ref) {
            valueMap.set(n.id, ref.int);
          }
        } else if (n.data?.int) {
          valueMap.set(n.id, n.data.int);
        }
      }
    });
    return valueMap;
  }, [nodes, sheets]);

  // Get RGBA values from connections or default to 0
  const color32Value = useMemo(() => {
    if (mapType !== CalculatorNodeMapperTypes.Color32) {
      return new BitInt(0n, 32);
    }

    if (hasColor32Connection) {
      // Use 32-bit input if connected
      const connection = node.connections?.['input-color32'];
      if (connection && typeof connection === 'string') {
        const parsed = parseConnectionRef(connection);
        if (parsed) {
          const sourceValue = nodeValues.get(parsed.nodeId);
          if (sourceValue) {
            return new BitInt(sourceValue.getValue(), 32);
          }
        }
      }
      return new BitInt(0n, 32);
    }

    // Otherwise, compose from RGBA inputs
    const getInputValue = (inputId: string): number => {
      const connection = node.connections?.[inputId];
      if (!connection || typeof connection !== 'string') return 0;

      const parsed = parseConnectionRef(connection);
      if (!parsed) return 0;

      const sourceValue = nodeValues.get(parsed.nodeId);
      if (!sourceValue) return 0;

      return sourceValue.getLSByte();
    };

    const r = getInputValue('input-r');
    const g = getInputValue('input-g');
    const b = getInputValue('input-b');
    const a = getInputValue('input-a');

    return BitInt.fromRBGAColor({ r, g, b, a });
  }, [mapType, node.connections, hasColor32Connection, nodeValues]);

  const handleColor32ComponentChange = useCallback(
    (component: ColorRGBAByteIndexBE) => (newValue: number) => {
      const componentInputMap = (['r', 'g', 'b', 'a'] as const)[component];

      // Invalid or missing sources are read-only
      if (!editableChannels[componentInputMap]) return;

      // If we have a 32-bit connection, update that source
      if (hasColor32Connection) {
        const inputConnection = node.connections?.['input-color32'];
        if (inputConnection && typeof inputConnection === 'string') {
          const parsed = parseConnectionRef(inputConnection);
          if (parsed) {
            const sourceNode = nodes.find(n => n.id === parsed.nodeId);
            if (sourceNode && sourceNode.type === CalculatorNodeTypes.Number) {
              const newColor32Value = BitInt.fromBitInt(color32Value);
              newColor32Value.setColor32PartValue(0, component, newValue);

              if (sourceNode.refId) {
                // An editable C32 source is exactly 32-bit, so write the whole value (this keeps
                // the reference's resolution); keepResolution would write only the value's
                // minimal width and leave cleared high bytes set
                updateNumberNodeReference(sourceNode.id, { int: newColor32Value.getValue() });
              } else {
                updateNumberNodeDataInt(sourceNode.id, newColor32Value.getValue(), 32, {
                  keepResolution: true,
                });
              }
            }
          }
        }
      } else {
        // Update the individual component connection
        const componentInputId = `input-${componentInputMap}`;
        const inputConnection = node.connections?.[componentInputId];
        if (inputConnection && typeof inputConnection === 'string') {
          const parsed = parseConnectionRef(inputConnection);
          if (parsed) {
            const sourceNode = nodes.find(n => n.id === parsed.nodeId);
            if (sourceNode && sourceNode.type === CalculatorNodeTypes.Number) {
              if (sourceNode.refId) {
                updateNumberNodeReference(
                  sourceNode.id,
                  { int: BigInt(newValue) },
                  { keepResolution: true }
                );
              } else {
                updateNumberNodeDataInt(sourceNode.id, BigInt(newValue), 8, {
                  keepResolution: true,
                });
              }
            }
          }
        }
      }
    },
    [
      color32Value,
      editableChannels,
      hasColor32Connection,
      node,
      nodes,
      updateNumberNodeDataInt,
      updateNumberNodeReference,
    ]
  );

  return {
    hasColor32Connection,
    color32Value,
    handleColor32ComponentChange,
  };
}
