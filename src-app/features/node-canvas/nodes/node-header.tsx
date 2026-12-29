import React, { type ReactNode } from 'react';
import cc from 'classcat';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './node-header.module.scss';

export type NodeHeaderAction = {
  id: string;
  hint: string;
  pressed?: boolean;
  menuExpanded?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
} & ({ icon: ReactNode; text?: never } | { text: string; icon?: never });

export interface NodeHeaderActions {
  left?: readonly NodeHeaderAction[];
  right?: readonly NodeHeaderAction[];
}

export interface NodeHeaderProps {
  nodeId: string;
  backgroundColor: string;
  textColor: string;
  spacePressed: boolean;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  actions?: NodeHeaderActions;
}

export function NodeActionButton({
  action,
  inline = false,
}: {
  action: NodeHeaderAction;
  inline?: boolean;
}) {
  return (
    <button
      type="button"
      className={cc([styles.button, inline && styles.inline])}
      aria-label={action.hint}
      aria-pressed={action.menuExpanded === undefined ? action.pressed : undefined}
      aria-haspopup={action.menuExpanded === undefined ? undefined : 'menu'}
      aria-expanded={action.menuExpanded}
      data-header-action={action.id}
      data-export="skip"
      onMouseDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        action.onClick(e);
      }}
    >
      {action.icon ?? action.text}
      {action.text !== action.hint && action.id !== 'more' && action.id !== 'close' && (
        <HoverHint
          kind="help"
          hint={() => action.hint}
          disabled={action.menuExpanded || action.pressed}
        />
      )}
    </button>
  );
}

function ActionButtons({
  actions,
  side,
}: {
  actions: readonly NodeHeaderAction[];
  side: 'left' | 'right';
}) {
  if (!actions.length) return null;
  return (
    <div className={side === 'left' ? styles.left : styles.right}>
      {actions.map(action => (
        <NodeActionButton key={action.id} action={action} />
      ))}
    </div>
  );
}

export function NodeHeader({
  nodeId,
  backgroundColor,
  textColor,
  spacePressed,
  children,
  onDragStart,
  actions,
}: NodeHeaderProps) {
  const left = actions?.left ?? [];
  const right = actions?.right ?? [];
  return (
    <div
      data-node-header
      onMouseDown={e => {
        if (!spacePressed) onDragStart(e, nodeId);
      }}
      className={styles.root}
      style={{
        backgroundColor,
        color: textColor,
        cursor: spacePressed ? 'grab' : 'move',
        borderColor: backgroundColor,
        paddingInline: 32 + 24 * Math.max(0, left.length - 1, right.length - 1),
      }}
    >
      <ActionButtons actions={left} side="left" />
      <span className={styles.text}>{children}</span>
      <ActionButtons actions={right} side="right" />
    </div>
  );
}
