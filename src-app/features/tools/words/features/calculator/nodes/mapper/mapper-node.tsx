import React from 'react';
import { ColorRGBAByteIndexesBE } from '@shared/domain/colors';
import { CalculatorNodeTypes, CalculatorNodeMapperTypes } from '@shared/tools/words/domain/blocks';
import { BitsMapper } from '@/words/ui/mappers/bits-mapper';
import { Color32Mapper } from '@/words/ui/mappers/color32-mapper';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useColor32MapperHandler } from './use-color32-mapper-handler';
import { useMapperNodeHandler } from './use-mapper-node-handler';
import { useBitsMapperHandler } from './use-bits-mapper-handler';
import styles from './mapper-node.module.scss';
import { MapperNodeProps } from './types';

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

  const { colors, title, connectionDefinitions, nodes, activePointId } = useMapperNodeHandler({
    node,
    hoveredPointId: baseProps.hoveredPointId,
  });
  const { handleBitsValueChange } = useBitsMapperHandler({
    node,
    nodes,
    value,
  });
  const { hasColor32Connection, color32Value, handleColor32ComponentChange } =
    useColor32MapperHandler({
      node,
      nodes,
    });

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
        {title}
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
                  onChange={handleBitsValueChange}
                />
              )}
              {node.mapType === CalculatorNodeMapperTypes.Color32 && (
                <Color32Mapper
                  value={color32Value}
                  locked={!hasColor32Connection && !node.connections?.['input-r']}
                  onChangeR={handleColor32ComponentChange(ColorRGBAByteIndexesBE.R)}
                  onChangeG={handleColor32ComponentChange(ColorRGBAByteIndexesBE.G)}
                  onChangeB={handleColor32ComponentChange(ColorRGBAByteIndexesBE.B)}
                  onChangeA={handleColor32ComponentChange(ColorRGBAByteIndexesBE.A)}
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
