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
import { computeColor32MapperValue } from '../../helpers/color32-mapper-value';
import { getNumberNodeValue } from '../../hooks/use-node-values';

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

  // The same value computeNodeValues gives the mapper; no value shows as 0 (all channels locked)
  const sheets = useCalculatorBitsSheetReferences();
  const color32Value = useMemo(() => {
    if (mapType !== CalculatorNodeMapperTypes.Color32) {
      return new BitInt(0n, 32);
    }

    // Mapper inputs are fed by Number nodes only (their Mapper port)
    const computed = computeColor32MapperValue(node, connectionRef => {
      const parsed = parseConnectionRef(connectionRef);
      const sourceNode = parsed && nodes.find(n => n.id === parsed.nodeId);
      return sourceNode ? getNumberNodeValue(sourceNode, sheets) : null;
    });

    return new BitInt(computed?.value ?? 0n, 32);
  }, [mapType, node, nodes, sheets]);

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
                updateNumberNodeReference(
                  sourceNode.id,
                  { int: newColor32Value.getValue() },
                  { width: 32 }
                );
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
                updateNumberNodeReference(sourceNode.id, { int: BigInt(newValue) }, { width: 8 });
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
