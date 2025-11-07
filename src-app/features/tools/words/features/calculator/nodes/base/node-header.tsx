import React, { ReactNode, useRef, useEffect, useState } from 'react';
import { LuX as CloseIcon } from 'react-icons/lu';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useNodeDimensions } from '../../contexts/node-dimensions-context';
import styles from './node-header.module.scss';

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
      className={styles.root}
      style={{
        backgroundColor,
        color: textColor,
        cursor: spacePressed ? 'grab' : 'move',
        borderColor: backgroundColor,
      }}
    >
      {children}
      {onDelete && (
        <span
          onClick={handleDeleteClick}
          onMouseEnter={() => setIsCloseHovered(true)}
          onMouseLeave={() => setIsCloseHovered(false)}
          className={styles.btnDelete}
          style={{
            opacity: isHovered ? 1 : 0,
            backgroundColor: isCloseHovered ? '#0000004b' : 'transparent',
          }}
        >
          <CloseIcon />
        </span>
      )}
    </div>
  );
};
