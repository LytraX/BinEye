import React, { useLayoutEffect, useRef } from 'react';
import { useNodeCanvasEngine } from '../engine/engine-context';
import type { CanvasNode } from './types';
import nodesStyles from './nodes.module.scss';

export interface NodeShellProps {
  node: CanvasNode;
  zIndex?: number;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
  /**
   * A plain left-click on the node's own surface (not on a socket or a control inside it) opens
   * its menu (task 160: the junction's dot is a control, unlike the empty body of a real node)
   */
  onBodyClick?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}

/**
 * Root element of every node on a node canvas. The engine owns its position (`transform`), so React
 * never re-renders a node to move it.
 */
export function NodeShell({ node, zIndex, style, onClick, onBodyClick, children }: NodeShellProps) {
  const engine = useNodeCanvasEngine();
  const rootRef = useRef<HTMLDivElement>(null);
  const { id, x, y } = node;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return engine.attachNode(id, root);
  }, [engine, id]);

  // Runs after attach on mount (effects run in order), and on every committed position change
  useLayoutEffect(() => {
    engine.setNodePosition(id, x, y);
  }, [engine, id, x, y]);

  return (
    <div
      ref={rootRef}
      id={`calc-node-${id}`}
      data-node-canvas-node={id}
      onMouseDown={e => {
        onClick?.(e, id);
        if (
          e.button === 0 &&
          !(e.target as Element).closest('button, input, textarea, select, [data-point-id]')
        ) {
          onBodyClick?.(e);
        }
      }}
      className={nodesStyles.root}
      style={{ ...style, zIndex: zIndex ?? 0 }}
    >
      {children}
    </div>
  );
}
