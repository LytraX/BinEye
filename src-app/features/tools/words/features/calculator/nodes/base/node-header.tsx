import React, { ReactNode, useRef, useEffect, useState } from 'react';
import { LuX as CloseIcon } from 'react-icons/lu';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useNodeDimensions } from '../../contexts/node-dimensions-context';

export interface NodeHeaderProps {
  nodeId: string;
  backgroundColor: string;
  textColor: string;
  spacePressed: boolean;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onDelete?: (e: React.MouseEvent, nodeId: string) => void;
}

export const NodeHeader: React.FC<NodeHeaderProps> = ({
  nodeId,
  backgroundColor,
  textColor,
  spacePressed,
  children,
  onDragStart,
  onDelete,
}) => {
  const headerRef = useRef<HTMLDivElement>(null);
  const { setHeaderHeight } = useNodeDimensions();
  const [isHovered, setIsHovered] = useState(false);
  const [isCloseHovered, setIsCloseHovered] = useState(false);

  useEffect(() => {
    if (headerRef.current) {
      const updateHeight = () => {
        if (headerRef.current) {
          const zoom = useCalculatorStore.getState().zoom;
          const rect = headerRef.current.getBoundingClientRect();
          setHeaderHeight(nodeId, rect.height / zoom);
        }
      };

      updateHeight();

      const observer = new ResizeObserver(updateHeight);
      observer.observe(headerRef.current);

      return () => observer.disconnect();
    }
  }, [nodeId, setHeaderHeight]);

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onDelete) {
      onDelete(e, nodeId);
    }
  };

  return (
    <div
      ref={headerRef}
      onMouseDown={e => {
        if (!spacePressed) {
          onDragStart(e, nodeId);
        }
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        backgroundColor,
        color: textColor,
        padding: '4px 8px',
        fontWeight: 600,
        fontSize: '14px',
        userSelect: 'none',
        textAlign: 'center',
        cursor: spacePressed ? 'grab' : 'move',
        borderRadius: '8px 8px 0 0',
        border: `1px solid ${backgroundColor}`,
        borderBottom: 'none',
        position: 'relative',
      }}
    >
      {children}
      {onDelete && (
        <span
          onClick={handleDeleteClick}
          onMouseEnter={() => setIsCloseHovered(true)}
          onMouseLeave={() => setIsCloseHovered(false)}
          style={{
            position: 'absolute',
            right: 4,
            top: '50%',
            transform: 'translateY(-50%)',
            opacity: isHovered ? 1 : 0,
            transition: 'opacity 0.2s',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 20,
            height: 20,
            fontSize: 16,
            borderRadius: 3,
            backgroundColor: isCloseHovered ? '#0000004b' : 'transparent',
            // color: isCloseHovered ? '#ef4444' : textColor,
            pointerEvents: 'auto',
          }}
        >
          <CloseIcon />
        </span>
      )}
    </div>
  );
};
