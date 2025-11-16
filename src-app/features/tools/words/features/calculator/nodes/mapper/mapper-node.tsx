import React, { useMemo, useCallback } from 'react';
import {
  BitIntResolution,
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
} from '@shared/tools/words/domain/blocks';
import { BitsMapper } from '@/words/ui/mappers/bits-mapper';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { parseConnectionRef } from '../../helpers/connection-helpers';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import styles from './mapper-node.module.scss';

interface MapperNodeProps extends NodeProps {
  value: { value: bigint; bits: BitIntResolution } | null;
}

const MapperNodeComponent: React.FC<MapperNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Mapper) {
    throw new Error('MapperNode can only render nodes of type "mapper"');
  }

  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);
  const nodes = useCalculatorStore(state => state.nodes);

  // Get the active point ID from connection state
  // hoveredPointId is in format "nodeId::pointId", so we need to extract just the pointId
  const activePointId = baseProps.hoveredPointId
    ? (() => {
        const parts = baseProps.hoveredPointId.split('::');
        if (parts.length === 2 && parts[0] === node.id) {
          const pointId = parts[1];
          return node.connections && node.connections[pointId] ? pointId : null;
        }

        return null;
      })()
    : null;

  // Handler for when mapper value changes (bit toggles)
  const handleValueChange = useCallback(
    (newValue: bigint) => {
      // Find the source node from the mapper's input connection
      const inputConnection = node.connections['input-mapper'];
      if (!inputConnection || typeof inputConnection !== 'string') {
        return;
      }

      const parsed = parseConnectionRef(inputConnection);
      if (!parsed) {
        return;
      }

      // Find the source node
      const sourceNode = nodes.find(n => n.id === parsed.nodeId);
      if (!sourceNode || sourceNode.type !== CalculatorNodeTypes.Number) {
        return;
      }

      // Update the source node's value
      if (sourceNode.refId) {
        // If it's a referenced node, update the reference
        updateNumberNodeReference(sourceNode.id, { int: newValue });
      } else {
        // If it's a direct value node, update the data
        if (value) {
          updateNumberNodeDataInt(sourceNode.id, newValue, value.bits);
        }
      }
    },
    [node, nodes, value, updateNumberNodeDataInt, updateNumberNodeReference]
  );

  return (
    <div
      id={`calc-node-${node.id}`}
      onMouseDown={e => onClick && onClick(e, node.id)}
      className={nodesStyles.root}
      style={
        {
          ...colors.var.definitions,
          left: node.x,
          top: node.y,
          minWidth: 360,
          zIndex: zIndex ?? 0,
        } as React.CSSProperties
      }
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onDeletePress={onDelete}
      >
        Mapper
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        x={node.x}
        y={node.y}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
      >
        <div className={nodesStyles.container}>
          <div className={styles.valueContainer}>
            {/* Value Display based on mapper type */}

            <div className={styles.valueDisplay}>
              {node.mapType === CalculatorNodeMapperTypes.Bits && (
                <BitsMapper
                  bits={value?.bits ?? 8}
                  intValue={value?.value ?? 0n}
                  locked={value === null}
                  onChange={handleValueChange}
                />
              )}
            </div>
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const MapperNode = React.memo(MapperNodeComponent);
