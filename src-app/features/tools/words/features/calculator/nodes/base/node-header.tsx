import React, { ReactNode, useRef, useEffect, useState } from 'react';
import cc from 'classcat';
import { LuEllipsisVertical as MoreIcon, LuX as CloseIcon } from 'react-icons/lu';
import { useCalculatorNodeMoreMenu, useCalculatorStore } from '@/words/stores/calculator-store';
import { useNodeDimensions } from '../../contexts/node-dimensions-context';
import styles from './node-header.module.scss';

export interface NodeHeaderProps {
  nodeId: string;
  backgroundColor: string;
  textColor: string;
  spacePressed: boolean;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onMorePress?: (e: React.MouseEvent, nodeId: string) => void;
  onDeletePress?: (e: React.MouseEvent, nodeId: string) => void;
}

export const NodeHeader: React.FC<NodeHeaderProps> = ({
  nodeId,
  backgroundColor,
  textColor,
  spacePressed,
  children,
  onDragStart,
  onMorePress,
  onDeletePress,
}) => {
  const headerRef = useRef<HTMLDivElement>(null);
  const { setHeaderHeight } = useNodeDimensions();
  const { node: moreMenuNode } = useCalculatorNodeMoreMenu();
  const [isHovered, setIsHovered] = useState(false);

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

  const handleMoreClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onMorePress) {
      onMorePress(e, nodeId);
    }
  };

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onDeletePress) {
      onDeletePress(e, nodeId);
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
      style={
        {
          backgroundColor,
          color: textColor,
          cursor: spacePressed ? 'grab' : 'move',
          borderColor: backgroundColor,
          '--buttons-opacity': isHovered ? 1 : 0,
        } as React.CSSProperties
      }
    >
      {onMorePress && (
        <span
          onClick={handleMoreClick}
          className={cc([
            styles.button,
            styles.buttonLeft,
            moreMenuNode?.id === nodeId && styles.buttonActive,
          ])}
        >
          <MoreIcon />
        </span>
      )}
      <span className={styles.text}>{children}</span>
      {onDeletePress && (
        <span onClick={handleDeleteClick} className={cc([styles.button, styles.buttonRight])}>
          <CloseIcon />
        </span>
      )}
    </div>
  );
};
