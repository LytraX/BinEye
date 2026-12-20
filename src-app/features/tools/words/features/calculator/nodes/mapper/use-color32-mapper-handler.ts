import { useMemo, useCallback } from 'react';
import { ColorRGBAByteIndexBE, ColorRGBAKey } from '@shared/domain/colors';
import { BitInt } from '@shared/tools/words/bitint';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { Edge, sourceOf } from '@shared/domain/edges';
import { isKind } from '@shared/tools/words/node-types/models';
import { COLOR32_MAPPER_CHANNEL_INPUTS } from '@shared/tools/words/node-types/mapper-color32/model';
import { MapperNodeValue } from './types';

export function useColor32MapperHandler({
  node,
  edges,
  value,
  editableChannels,
}: {
  node: CalculatorNode;
  /** The sheet's edges, each from its input's real source (`sourceEdges`) */
  edges: readonly Edge[];
  /** The mapper's value (computeColor32MapperValue, through computeNodeValues) */
  value: MapperNodeValue;
  editableChannels: Record<ColorRGBAKey, boolean>;
}) {
  const setNumberNodeLowBits = useCalculatorStore(state => state.setNumberNodeLowBits);
  const isColor32 = isKind(node, 'mapper.color32');

  // Mapper inputs are fed by Number nodes only (their Mapper port)
  const sourceNodeOf = useCallback(
    (port: string) => {
      const source = sourceOf(edges, { node: node.id, port });
      const sourceNode = source && getCalculatorNodes().find(n => n.id === source.node);
      return isKind(sourceNode, 'number') ? sourceNode : undefined;
    },
    [edges, node.id]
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

        // The low 32 bits of the source (its own value or its linked sheet)
        setNumberNodeLowBits(sourceNode.id, newColor32Value.getValue(), 32);
      } else {
        // Update the channel's own source
        const sourceNode = sourceNodeOf(COLOR32_MAPPER_CHANNEL_INPUTS[channel]);
        if (!sourceNode) return;

        setNumberNodeLowBits(sourceNode.id, BigInt(newValue), 8);
      }
    },
    [color32Value, editableChannels, hasColor32Connection, sourceNodeOf, setNumberNodeLowBits]
  );

  return {
    hasColor32Connection,
    color32Value,
    handleColor32ComponentChange,
  };
}
