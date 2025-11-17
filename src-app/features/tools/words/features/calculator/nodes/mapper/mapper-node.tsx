import React, { useMemo, useCallback } from 'react';
import {
  BitIntResolution,
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
} from '@shared/tools/words/domain/blocks';
import { BitsMapper } from '@/words/ui/mappers/bits-mapper';
import { Color32Mapper } from '@/words/ui/mappers/color32-mapper';
import {
  useCalculatorBitsSheetReferences,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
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

  // For color32 mapper, determine if we have a 32-bit connection
  const hasColor32Connection = useMemo(() => {
    if (node.mapType !== CalculatorNodeMapperTypes.Color32) return false;
    return !!node.connections?.['input-color32'];
  }, [node.mapType, node.connections]);

  // Get all number node values
  const sheets = useCalculatorBitsSheetReferences();
  const nodeValues = useMemo(() => {
    const valueMap = new Map<string, { value: bigint; bits: BitIntResolution }>();
    nodes.forEach(n => {
      if (n.type === CalculatorNodeTypes.Number) {
        if (n.refId) {
          const ref = sheets.get(n.refId);
          if (ref) {
            valueMap.set(n.id, {
              value: ref.int.getValue(),
              bits: ref.int.getResolution(),
            });
          }
        } else if (n.data?.int) {
          valueMap.set(n.id, {
            value: n.data.int.getValue(),
            bits: n.data.int.getResolution(),
          });
        }
      }
    });
    return valueMap;
  }, [nodes, sheets]);

  // Get RGBA values from connections or default to 0
  const color32Value = useMemo(() => {
    if (node.mapType !== CalculatorNodeMapperTypes.Color32) return 0;

    if (hasColor32Connection) {
      // Use 32-bit input if connected
      const connection = node.connections?.['input-color32'];
      if (connection && typeof connection === 'string') {
        const parsed = parseConnectionRef(connection);
        if (parsed) {
          const sourceValue = nodeValues.get(parsed.nodeId);
          if (sourceValue) {
            return Number(sourceValue.value & 0xffffffffn); // Mask to 32 bits
          }
        }
      }
      return 0;
    }

    // Otherwise, compose from RGBA inputs
    const getInputValue = (inputId: string): number => {
      const connection = node.connections?.[inputId];
      if (!connection || typeof connection !== 'string') return 0;

      const parsed = parseConnectionRef(connection);
      if (!parsed) return 0;

      const sourceValue = nodeValues.get(parsed.nodeId);
      if (!sourceValue) return 0;

      return Number(sourceValue.value & 0xffn); // Mask to 8 bits
    };

    const r = getInputValue('input-r');
    const g = getInputValue('input-g');
    const b = getInputValue('input-b');
    const a = getInputValue('input-a');

    return (r << 24) | (g << 16) | (b << 8) | a;
  }, [node.mapType, node.connections, hasColor32Connection, nodeValues]);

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

  // Handlers for color32 RGBA changes
  const handleColor32ComponentChange = useCallback(
    (component: 'r' | 'g' | 'b' | 'a', newValue: number) => {
      // Get current color value
      const currentValue = color32Value;
      const r = (currentValue >>> 24) & 0xff;
      const g = (currentValue >>> 16) & 0xff;
      const b = (currentValue >>> 8) & 0xff;
      const a = currentValue & 0xff;

      // Update the specific component
      const components = { r, g, b, a };
      components[component] = newValue;

      // Compose new color value
      const newColor32Value =
        (components.r << 24) | (components.g << 16) | (components.b << 8) | components.a;

      // If we have a 32-bit connection, update that source
      if (hasColor32Connection) {
        const inputConnection = node.connections?.['input-color32'];
        if (inputConnection && typeof inputConnection === 'string') {
          const parsed = parseConnectionRef(inputConnection);
          if (parsed) {
            const sourceNode = nodes.find(n => n.id === parsed.nodeId);
            if (sourceNode && sourceNode.type === CalculatorNodeTypes.Number) {
              if (sourceNode.refId) {
                updateNumberNodeReference(sourceNode.id, { int: BigInt(newColor32Value) });
              } else {
                updateNumberNodeDataInt(sourceNode.id, BigInt(newColor32Value), 32);
              }
            }
          }
        }
      } else {
        // Update the individual component connection
        const componentInputId = `input-${component}`;
        const inputConnection = node.connections?.[componentInputId];
        if (inputConnection && typeof inputConnection === 'string') {
          const parsed = parseConnectionRef(inputConnection);
          if (parsed) {
            const sourceNode = nodes.find(n => n.id === parsed.nodeId);
            if (sourceNode && sourceNode.type === CalculatorNodeTypes.Number) {
              if (sourceNode.refId) {
                updateNumberNodeReference(sourceNode.id, { int: BigInt(newValue) });
              } else {
                updateNumberNodeDataInt(sourceNode.id, BigInt(newValue), 8);
              }
            }
          }
        }
      }
    },
    [
      color32Value,
      hasColor32Connection,
      node,
      nodes,
      updateNumberNodeDataInt,
      updateNumberNodeReference,
    ]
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
              {node.mapType === CalculatorNodeMapperTypes.Color32 && (
                <Color32Mapper
                  value={color32Value}
                  locked={!hasColor32Connection && !node.connections?.['input-r']}
                  onChangeR={v => handleColor32ComponentChange('r', v)}
                  onChangeG={v => handleColor32ComponentChange('g', v)}
                  onChangeB={v => handleColor32ComponentChange('b', v)}
                  onChangeA={v => handleColor32ComponentChange('a', v)}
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
