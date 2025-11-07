import React, { useState, useMemo } from 'react';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { BaseNode, BaseNodeProps } from '../base/base-node';
import { NodeHeader } from '../base/node-header';

export interface NumberNodeProps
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

  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);

  const displayValue = node.data?.int ? Number(node.data.int.getValue()) : 0;

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(displayValue.toString());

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

  const handleInputClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsEditing(true);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEditValue(e.target.value);
  };

  const handleInputBlur = () => {
    setIsEditing(false);
    try {
      const numValue = parseInt(editValue, 10);
      if (!isNaN(numValue)) {
        updateNumberNodeDataInt(node.id, numValue);
      } else {
        setEditValue(displayValue.toString());
      }
    } catch (err) {
      setEditValue(displayValue.toString());
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleInputBlur();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
      setEditValue(displayValue.toString());
    }
  };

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
        width: 200,
        zIndex: zIndex ?? 0,
      }}
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor="#f59e0b"
        textColor="#0f172a"
        spacePressed={baseProps.spacePressed}
        zoom={baseProps.zoom}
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
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            backgroundColor: '#1e293b',
            border: '1px solid #f59e0b',
            borderRadius: '0 0 8px 8px',
            borderTop: 'none',
            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.5)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Value Input/Display */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            {isEditing ? (
              <input
                type="text"
                value={editValue}
                onChange={handleInputChange}
                onBlur={handleInputBlur}
                onKeyDown={handleInputKeyDown}
                autoFocus
                style={{
                  width: '100%',
                  fontSize: '20px',
                  fontWeight: 'bold',
                  fontFamily: 'monospace',
                  textAlign: 'center',
                  backgroundColor: '#0f172a',
                  color: '#f59e0b',
                  border: '1px solid #f59e0b',
                  borderRadius: '4px',
                  padding: '4px 8px',
                  outline: 'none',
                }}
              />
            ) : (
              <div
                onClick={handleInputClick}
                style={{
                  fontSize: '24px',
                  fontWeight: 'bold',
                  color: '#f8fafc',
                  fontFamily: 'monospace',
                  cursor: 'text',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  transition: 'background-color 0.2s',
                  minWidth: '60px',
                  textAlign: 'center',
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.backgroundColor = 'rgba(245, 158, 11, 0.1)';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.backgroundColor = 'transparent';
                }}
              >
                {displayValue}
              </div>
            )}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const NumberNode = React.memo(NumberNodeComponent);
