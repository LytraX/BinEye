import React, { useMemo, useRef } from 'react';
import { ColorRGBAByteIndexesBE } from '@shared/domain/colors';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { BitsMapper } from '@ui/controls/bits-mapper';
import { Color32Mapper } from '@/words/ui/mappers/color32-mapper';
import { isKind } from '@shared/tools/words/node-types/models';
import { getColor32MapperEditableChannels } from '@shared/tools/words/node-types/mapper-color32/model';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import { useColor32MapperHandler } from './use-color32-mapper-handler';
import { useMapperNodeHandler } from './use-mapper-node-handler';
import { useBitsMapperHandler } from './use-bits-mapper-handler';
import styles from './mapper-node.module.scss';
import type { KindNodeProps } from '../../node-types/types';

const MapperNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Mapper) {
    throw new Error('MapperNode can only render nodes of type "mapper"');
  }

  const { colors, title, connectionDefinitions, edges } = useMapperNodeHandler({
    node,
    colorToken,
    titleKey,
  });
  const { handleBitsValueChange } = useBitsMapperHandler({
    node,
    edges,
    value,
  });
  const { invalidPorts } = baseProps;
  const editableChannels = useMemo(
    () => getColor32MapperEditableChannels(node, edges, invalidPorts),
    [node, edges, invalidPorts]
  );
  const lockedChannels = useMemo(
    () => ({
      r: !editableChannels.r,
      g: !editableChannels.g,
      b: !editableChannels.b,
      a: !editableChannels.a,
    }),
    [editableChannels]
  );
  const { color32Value, handleColor32ComponentChange } = useColor32MapperHandler({
    node,
    edges,
    value,
    editableChannels,
  });

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: 360 } as React.CSSProperties}
    >
      {/* Header */}
      <NodeHeader
        titleRef={titleRef}
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {title}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
      >
        <div className={nodesStyles.container}>
          <div className={styles.valueContainer}>
            {/* Value Display based on mapper type */}

            <div className={styles.valueDisplay}>
              {isKind(node, 'mapper.bits') && (
                <BitsMapper
                  bits={value?.bits ?? 8}
                  intValue={value?.value ?? 0n}
                  locked={value === null}
                  onChange={handleBitsValueChange}
                />
              )}
              {isKind(node, 'mapper.color32') && (
                <Color32Mapper
                  value={color32Value}
                  locked={lockedChannels}
                  onChangeR={handleColor32ComponentChange(ColorRGBAByteIndexesBE.R)}
                  onChangeG={handleColor32ComponentChange(ColorRGBAByteIndexesBE.G)}
                  onChangeB={handleColor32ComponentChange(ColorRGBAByteIndexesBE.B)}
                  onChangeA={handleColor32ComponentChange(ColorRGBAByteIndexesBE.A)}
                />
              )}
            </div>
          </div>
        </div>
      </NodeBody>
    </NodeShell>
  );
};

export const MapperNode = React.memo(MapperNodeComponent);
