import React, { ReactNode, useMemo, useRef, useLayoutEffect } from 'react';
import { ConnectionPointDefinition, PortType } from '../geometry/ports';
import { portKey } from '../graph/edges';
import { useNodeCanvasEngine, useNodeLayout } from '../engine/engine-context';
import { ConnectionDot } from '../ui/connection-dot';
import styles from './base-node.module.scss';

export interface BaseNodeProps {
  nodeId: string;
  spacePressed: boolean;
  connectionDefinitions: ConnectionPointDefinition[];
  /** Key (`portKey`) of the port hovered while dragging a connection */
  hoveredPointId: string | null;
  /** Key of the hovered port when it is connected (dropping would replace its connection) */
  activePortKey: string | null;
  dotRadius?: number;
  children: ReactNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onConnectionMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: PortType,
    label?: string
  ) => void;
  // Optional map of anchor IDs to their element refs for anchor-based positioning
  anchorRefs?: Map<string, React.RefObject<HTMLElement | null>>;
  // Keys (`portKey`) of this node's ports whose connection is invalid
  invalidPorts: ReadonlySet<string>;
  /**
   * The ids of this node's ports that have a wire (task 138): drawn at full strength, the others
   * faded. Absent, every port at full strength (a tool whose ports don't say it: Words)
   */
  wiredPorts?: ReadonlySet<string>;
  /** The node's ground (a plain colour): a free port's colour is mixed with it (task 138) */
  portGround?: string;
  /**
   * A port's hover in words, in place of its `description` (task 138), asked when the pointer
   * reaches the port, so it says what the sheet has then
   */
  portHover?: (def: ConnectionPointDefinition) => string | undefined;
}

export function BaseNode({
  nodeId,
  spacePressed,
  connectionDefinitions,
  hoveredPointId,
  activePortKey,
  dotRadius = 6,
  children,
  onConnectionMouseDown,
  anchorRefs,
  invalidPorts,
  wiredPorts,
  portGround,
  portHover,
}: BaseNodeProps) {
  const engine = useNodeCanvasEngine();
  const bodyRef = useRef<HTMLDivElement>(null);
  const layout = useNodeLayout(nodeId);
  // One callback for every dot, so a dot's memo holds
  const hoverOf = useMemo(
    () =>
      portHover
        ? (id: string) => {
            const def = connectionDefinitions.find(d => d.id === id);
            return def ? portHover(def) : undefined;
          }
        : undefined,
    [portHover, connectionDefinitions]
  );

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

            const pointKey = portKey({ node: nodeId, port: def.id });

            return (
              <ConnectionDot
                key={def.id}
                id={def.id}
                type={def.type}
                subType={def.subType}
                glyph={def.glyph}
                wired={wiredPorts ? wiredPorts.has(def.id) : true}
                ground={portGround}
                stacked={def.stacked}
                left={port.x - layout.bodyX}
                top={port.y - layout.bodyY}
                relX={port.relX}
                y={def.y}
                dotRadius={dotRadius}
                isHovered={hoveredPointId === pointKey}
                isActive={activePortKey === pointKey}
                isInvalid={invalidPorts.has(pointKey)}
                spacePressed={spacePressed}
                nodeId={nodeId}
                label={def.label}
                description={def.description}
                hover={hoverOf}
                invalidDescription={def.invalidDescription}
                onMouseDown={onConnectionMouseDown}
              />
            );
          })}
      </div>
    </div>
  );
}
