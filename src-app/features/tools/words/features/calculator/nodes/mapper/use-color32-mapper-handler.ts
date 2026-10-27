import { useMemo, useCallback } from 'react';
import { ColorRGBAByteIndexBE, ColorRGBAKey } from '@shared/domain/colors';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { Edge, sourceOf } from '../../graph/edges';
import { isKind } from '../../node-types/models';
import { COLOR32_MAPPER_CHANNEL_INPUTS } from '../../node-types/mapper-color32/model';
import { MapperNodeValue } from './types';

export function useColor32MapperHandler({
  node,
  nodes,
  edges,
  value,
  editableChannels,
}: {
  node: CalculatorNode;
  nodes: CalculatorNode[];
  edges: readonly Edge[];
  /** The mapper's value (computeColor32MapperValue, through computeNodeValues) */
  value: MapperNodeValue;
  editableChannels: Record<ColorRGBAKey, boolean>;
}) {
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);
  const isColor32 = isKind(node, 'mapper.color32');

  // Mapper inputs are fed by Number nodes only (their Mapper port)
  const sourceNodeOf = useCallback(
    (port: string) => {
      const source = sourceOf(edges, { node: node.id, port });
      const sourceNode = source && nodes.find(n => n.id === source.node);
      return isKind(sourceNode, 'number') ? sourceNode : undefined;
    },
    [edges, node.id, nodes]
  );

  // For color32 mapper, determine if we have a 32-bit connection
  const hasColor32Connection = useMemo(() => {
    if (!isColor32) return false;
    return !!sourceOf(edges, { node: node.id, port: 'input-color32' });
  }, [isColor32, edges, node.id]);

  // No value shows as 0 (all channels locked)
  const color32Value = useMemo(
    () => new BitInt(isColor32 ? (value?.value ?? 0n) : 0n, 32),
    [isColor32, value]
  );

  const handleColor32ComponentChange = useCallback(
    (component: ColorRGBAByteIndexBE) => (newValue: number) => {
      const channel = (['r', 'g', 'b', 'a'] as const)[component];

      // Invalid or missing sources are read-only
      if (!editableChannels[channel]) return;

      if (hasColor32Connection) {
        // With a 32-bit connection, update that source
        const sourceNode = sourceNodeOf('input-color32');
        if (!sourceNode) return;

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
      } else {
        // Update the channel's own source
        const sourceNode = sourceNodeOf(COLOR32_MAPPER_CHANNEL_INPUTS[channel]);
        if (!sourceNode) return;

        if (sourceNode.refId) {
          updateNumberNodeReference(sourceNode.id, { int: BigInt(newValue) }, { width: 8 });
        } else {
          updateNumberNodeDataInt(sourceNode.id, BigInt(newValue), 8, {
            keepResolution: true,
          });
        }
      }
    },
    [
      color32Value,
      editableChannels,
      hasColor32Connection,
      sourceNodeOf,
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
