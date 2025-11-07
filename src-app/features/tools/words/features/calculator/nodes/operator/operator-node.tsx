import React, { useMemo, useState } from 'react';
import { Box } from '@mui/joy';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  BitOperations,
} from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { NumericControl } from '@ui/numeric-control';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { BaseNode, BaseNodeProps } from '../base/base-node';
import { NodeHeader } from '../base/node-header';

export interface OperatorNodeProps
  extends Omit<
    BaseNodeProps,
    'x' | 'y' | 'children' | 'connectionDefinitions' | 'width' | 'height' | 'activePointId'
  > {
  node: CalculatorNode;
  value: number | null;
  zIndex?: number;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}

const operatorLabels: Record<string, string> = {
  [BitOperations.BitwiseAnd]: 'AND',
  [BitOperations.BitwiseOr]: 'OR',
  [BitOperations.BitwiseXor]: 'XOR',
  [BitOperations.BitwiseNot]: 'NOT',
  [BitOperations.ShiftLeft]: '<<',
  [BitOperations.ShiftRight]: '>>',
  [BitOperations.ShiftRightUnsigned]: '>>>',
};

const OperatorNodeComponent: React.FC<OperatorNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Operation) {
    throw new Error('OperatorNode can only render nodes of type "operator"');
  }

  const [hoveredContent, setHoveredContent] = useState<boolean>(false);
  const updateNodeInputCount = useCalculatorStore(state => state.updateNodeInputCount);

  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);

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

  const operatorLabel = operatorLabels[node.operation] || node.operation;

  // Check if this operation supports dynamic inputs
  const supportsDynamicInputs =
    node.operation === BitOperations.BitwiseAnd ||
    node.operation === BitOperations.BitwiseOr ||
    node.operation === BitOperations.BitwiseXor;

  return (
    <div
      onMouseDown={e => onClick && onClick(e, node.id)}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transform: `translate(${node.x * baseProps.zoom + baseProps.pan.x}px, ${
          node.y * baseProps.zoom + baseProps.pan.y
        }px) scale(${baseProps.zoom})`,
        transformOrigin: 'center center',
        pointerEvents: 'auto',
        width: 380,
        zIndex: zIndex ?? 0,
      }}
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor="#8b5cf6"
        textColor="#0f172a"
        spacePressed={baseProps.spacePressed}
        zoom={baseProps.zoom}
        onDragStart={baseProps.onDragStart}
        onDelete={onDelete}
      >
        {operatorLabel}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        x={node.x}
        y={node.y}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            backgroundColor: '#1e293b',
            border: '1px solid #8b5cf6',
            borderRadius: '0 0 8px 8px',
            borderTop: 'none',
            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.5)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              marginInline: '24px',
              marginBlock: '12px',
            }}
            onMouseEnter={() => setHoveredContent(true)}
            onMouseLeave={() => setHoveredContent(false)}
          >
            {/* Value Display */}
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
                fontSize: '24px',
                fontWeight: 'bold',
                color: '#f8fafc',
                fontFamily: 'monospace',
                minHeight: '60px',
                pointerEvents: 'none',
              }}
            >
              {value !== null ? value : '?'}
            </div>
            {supportsDynamicInputs && (
              <Box>
                <NumericControl
                  label="Inputs count"
                  containerProps={{ sx: { opacity: hoveredContent ? 1 : 0.3 } }}
                  labelProps={{
                    sx: {
                      alignSelf: 'center',
                      color: 'text.secondary',
                    },
                  }}
                  value={node.inputCount ?? 2}
                  minimumValue={2}
                  maximumValue={6}
                  onChange={v => {
                    updateNodeInputCount(node.id, v);
                  }}
                />
              </Box>
            )}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const OperatorNode = React.memo(OperatorNodeComponent);
