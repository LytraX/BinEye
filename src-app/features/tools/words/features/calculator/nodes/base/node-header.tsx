import React, { ReactNode, useState } from 'react';
import cc from 'classcat';
import { LuEllipsisVertical as MoreIcon, LuX as CloseIcon } from 'react-icons/lu';
import { useCalculatorNodeMoreMenu } from '@/words/stores/calculator-store';
import styles from './node-header.module.scss';

export interface NodeHeaderProps {
  nodeId: string;
  backgroundColor: string;
  textColor: string;
  spacePressed: boolean;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onMorePress?: (e: React.MouseEvent<HTMLElement>, nodeId: string) => void;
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
  const { node: moreMenuNode } = useCalculatorNodeMoreMenu();
  const [isHovered, setIsHovered] = useState(false);

  const handleMoreClick = (e: React.MouseEvent<HTMLElement>) => {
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
          data-export="skip"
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
        <span
          onClick={handleDeleteClick}
          data-export="skip"
          className={cc([styles.button, styles.buttonRight])}
        >
          <CloseIcon />
        </span>
      )}
    </div>
  );
};
