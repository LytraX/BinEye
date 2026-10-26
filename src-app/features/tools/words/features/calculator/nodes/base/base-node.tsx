import React, { ReactNode, useRef, useLayoutEffect } from 'react';
import { CalculatorConnectionPointType } from '@shared/tools/words/domain/nodes';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import { useCalculatorEngine, useNodeLayout } from '../../engine/engine-context';
import { ConnectionDot } from '../../ui/connection-dot';
import styles from './base-node.module.scss';

export interface BaseNodeProps {
  nodeId: string;
  spacePressed: boolean;
  connectionDefinitions: ConnectionPointDefinition[];
  hoveredPointId: string | null;
  activePointId: string | null;
  dotRadius?: number;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onConnectionMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: CalculatorConnectionPointType,
    label?: string
  ) => void;
  // Optional map of anchor IDs to their element refs for anchor-based positioning
  anchorRefs?: Map<string, React.RefObject<HTMLElement | null>>;
  // Pre-computed bit resolutions for all number nodes (from useNodeValues)
  nodeBitResolutions: Map<string, BitIntResolution>;
  // Keys ("nodeId::pointId") of ports whose connection is invalid
  invalidPorts: ReadonlySet<string>;
}

export function BaseNode({
  nodeId,
  spacePressed,
  connectionDefinitions,
  hoveredPointId,
  activePointId,
  dotRadius = 6,
  children,
  onConnectionMouseDown,
  anchorRefs,
  invalidPorts,
}: BaseNodeProps) {
  const engine = useCalculatorEngine();
  const bodyRef = useRef<HTMLDivElement>(null);
  const layout = useNodeLayout(nodeId);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    return engine.attachNodeBody(nodeId, body, connectionDefinitions, anchorRefs);
  }, [engine, nodeId, connectionDefinitions, anchorRefs]);

  return (
    <div ref={bodyRef} className={styles.root}>
      <div className={styles.container}>
        {children}

        {/* Connection dots, positioned from the engine's measured port offsets */}
        {layout &&
          connectionDefinitions.map(def => {
            const port = layout.ports.get(def.id);
            if (!port) return null;

            const pointKey = `${nodeId}::${def.id}`;

            return (
              <ConnectionDot
                key={def.id}
                id={def.id}
                type={def.type}
                subType={def.subType}
                left={port.x - layout.bodyX}
                top={port.y - layout.bodyY}
                relX={port.relX}
                y={def.y}
                dotRadius={dotRadius}
                isHovered={hoveredPointId === pointKey}
                isActive={activePointId === def.id}
                isInvalid={invalidPorts.has(pointKey)}
                spacePressed={spacePressed}
                nodeId={nodeId}
                label={def.label}
                onMouseDown={onConnectionMouseDown}
              />
            );
          })}
      </div>
    </div>
  );
}
