import React, { useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
// import { Box } from '@mui/joy';
import {
  BitIntResolution,
  CalculatorNode,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/blocks';
import { SignMap } from '@shared/data-access/signmap';
// import { NumericControl } from '@ui/numeric-control';
import {
  useCalculatorBitsSheetReference,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import { CompactNumberInput } from '@/words/ui/compact-number/compact-number-input';
import { BitsSheetRecord } from '@data-access/bitssheet';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { getNumberNodeIntValue } from '../../helpers/node-value-helpers';
import { BaseNode, BaseNodeProps } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';

export interface NumberNodeProps
  extends Omit<
    BaseNodeProps,
    | 'x'
    | 'y'
    | 'children'
    | 'connectionDefinitions'
    | 'width'
    | 'height'
    | 'activePointId'
    | 'pan'
    | 'zoom'
  > {
  node: CalculatorNode;
  value: { value: bigint; bits: BitIntResolution } | null;
  zIndex?: number;
  onMoreMenu?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}

const NumberNodeComponent: React.FC<NumberNodeProps> = ({
  node,
  value,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Number) {
    throw new Error('NumberNode can only render nodes of type "number"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeData = useCalculatorStore(state => state.updateNumberNodeData);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);
  const updateNodePosition = useCalculatorStore(state => state.updateNodePosition);
  const refNumber = useCalculatorBitsSheetReference(node.refId);

  // Get the stored value and interpret it based on signMap
  const intValue = useMemo(() => {
    return getNumberNodeIntValue(node, refNumber);
  }, [node, refNumber]);

  // Memoize handlers to avoid recreating on every render
  const handleValueChange = useCallback(
    (value: bigint, metadata?: { signed: boolean; bits: BitIntResolution }) => {
      if (refNumber) {
        const newSheetData: Partial<BitsSheetRecord> = { int: value };
        if (metadata) {
          refNumber.signMap.setTop(metadata.bits, metadata.signed);
          newSheetData.signMap = refNumber.signMap.getMap();
        }

        updateNumberNodeReference(node.id, newSheetData);

        return;
      }

      // Pass resolution to prevent auto-adjustment
      updateNumberNodeDataInt(node.id, value, metadata?.bits);

      // Update sign map if metadata is provided (auto-adapt mode)
      if (metadata) {
        const signMap = new SignMap();
        signMap.setTop(metadata.bits, metadata.signed);

        updateNumberNodeData(node.id, { signMap });
      }
    },
    [refNumber, updateNumberNodeDataInt, node.id, updateNumberNodeReference, updateNumberNodeData]
  );

  const handleWidthChange = useCallback(
    (widthDelta: number) => {
      // Center the resize by moving node left by half the delta
      const newX = node.x - widthDelta / 2;
      updateNodePosition(node.id, newX, node.y);
    },
    [node.id, node.x, node.y, updateNodePosition]
  );

  // Create refs for elements you want to anchor to
  // const inputRef = useRef<HTMLInputElement>(null);

  // Build the anchor refs map
  // const anchorRefs = useMemo(() => {
  //   const map = new Map<string, React.RefObject<HTMLElement | null>>();
  //   map.set('input-a-test', inputRef); // ID must match anchorId
  //   return map;
  // }, []);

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
          minWidth: 200,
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
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {refNumber ? `"${refNumber.displayName}"` : t('tools.words.nodes.number')}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        x={node.x}
        y={node.y}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
        // anchorRefs={anchorRefs}
      >
        <div className={nodesStyles.container}>
          {/* Value Input/Display */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              flexDirection: 'column',
            }}
          >
            <CompactNumberInput
              type="integer"
              base={10}
              intValue={intValue}
              bits={refNumber?.int.getResolution()}
              signed={refNumber?.signMap.getTop(refNumber.int.getResolution())}
              onChange={handleValueChange}
              onWidthWillChange={handleWidthChange}
            />
            {/* <Box sx={{ width: '100%' }}>
              <NumericControl
                ref={inputRef}
                label="Inputs count"
                labelProps={{
                  sx: {
                    alignSelf: 'center',
                    color: 'text.secondary',
                  },
                }}
                // value={node.inputCount ?? 2}
                minimumValue={2}
                maximumValue={6}
                onChange={v => {
                  // updateNodeInputCount(node.id, v);
                }}
              />
            </Box> */}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const NumberNode = React.memo(NumberNodeComponent);
