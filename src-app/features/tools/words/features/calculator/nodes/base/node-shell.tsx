import React, { useLayoutEffect, useRef } from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useCalculatorEngine } from '../../engine/engine-context';
import nodesStyles from '../nodes.module.scss';

interface NodeShellProps {
  node: CalculatorNode;
  zIndex?: number;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
  children: React.ReactNode;
}

/**
 * Root element of every calculator node. The engine owns its position (`transform`), so React
 * never re-renders a node to move it.
 */
export function NodeShell({ node, zIndex, style, onClick, children }: NodeShellProps) {
  const engine = useCalculatorEngine();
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
      data-calculator-node={id}
      onMouseDown={e => onClick?.(e, id)}
      className={nodesStyles.root}
      style={{ ...style, zIndex: zIndex ?? 0 }}
    >
      {children}
    </div>
  );
}
