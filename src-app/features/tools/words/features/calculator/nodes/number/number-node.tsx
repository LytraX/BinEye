import React, { useMemo, useRef, useCallback } from 'react';
import { Box } from '@mui/joy';
import {
  BitIntResolution,
  CalculatorNode,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/blocks';
import { NumericControl } from '@ui/numeric-control';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberInput } from '@/words/ui/compact-number/compact-number-input';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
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
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}

const NumberNodeComponent: React.FC<NumberNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Number) {
    throw new Error('NumberNode can only render nodes of type "number"');
  }

  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeData = useCalculatorStore(state => state.updateNumberNodeData);
  const updateNodePosition = useCalculatorStore(state => state.updateNodePosition);

  // Get the stored value and interpret it based on signMap
  const intValue = useMemo(() => {
    if (!node.data?.int) return 0n;

    const unsignedValue = node.data.int.getValue();
    const resolution = node.data.int.getResolution();
    const isSigned = node.data.signMap?.get(resolution.toString());

    // If signed, convert from unsigned bit pattern to signed value
    if (isSigned) {
      const signBit = 1n << BigInt(resolution - 1);
      if (unsignedValue & signBit) {
        // Negative: subtract 2^resolution to get signed value
        const maxValue = 1n << BigInt(resolution);
        return unsignedValue - maxValue;
      }
    }
    return unsignedValue;
  }, [node.data?.int, node.data?.signMap]);

  // Memoize handlers to avoid recreating on every render
  const handleValueChange = useCallback(
    (value: bigint, metadata?: { signed: boolean; bits: BitIntResolution }) => {
      // Pass resolution to prevent auto-adjustment
      updateNumberNodeDataInt(node.id, value, metadata?.bits);

      // Update sign map if metadata is provided (auto-adapt mode)
      if (metadata) {
        const signMap = new Map<string, boolean>();
        signMap.set(metadata.bits.toString(), metadata.signed);
        updateNumberNodeData(node.id, { signMap });
      }
    },
    [node.id, updateNumberNodeDataInt, updateNumberNodeData]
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
        onDelete={onDelete}
      >
        Number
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
              // signed prop is intentionally undefined to enable auto-adapt mode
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
