import React, { ReactNode, useRef, useEffect, useState, useMemo } from 'react';
import { CalculatorConnectionPointType } from '@shared/tools/words/domain/nodes';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { ConnectionPointDefinition, isConnectionInvalid } from '../../helpers/connection-helpers';
import { useNodeDimensions } from '../../contexts/node-dimensions-context';
import { ConnectionDot } from '../../ui/connection-dot';
import styles from './base-node.module.scss';

export interface BaseNodeProps {
  nodeId: string;
  x: number; // World coordinates
  y: number; // World coordinates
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
}

export function BaseNode({
  nodeId,
  x,
  y,
  spacePressed,
  connectionDefinitions,
  hoveredPointId,
  activePointId,
  dotRadius = 6,
  children,
  onConnectionMouseDown,
  anchorRefs,
  nodeBitResolutions,
}: BaseNodeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const { setNodeDimensions } = useNodeDimensions();
  const nodes = useCalculatorStore(state => state.nodes);
  const currentNode = useMemo(() => nodes.find(n => n.id === nodeId), [nodes, nodeId]);

  useEffect(() => {
    if (containerRef.current) {
      const updateDimensions = () => {
        if (containerRef.current) {
          const zoom = useCalculatorStore.getState().zoom;
          const rect = containerRef.current.getBoundingClientRect();
          const newDimensions = { width: rect.width / zoom, height: rect.height / zoom };
          setDimensions(newDimensions);
          setNodeDimensions(nodeId, newDimensions);
        }
      };

      updateDimensions();

      const observer = new ResizeObserver(updateDimensions);
      observer.observe(containerRef.current);

      return () => observer.disconnect();
    }
  }, [nodeId, setNodeDimensions]);

  return (
    <div ref={containerRef} className={styles.root}>
      <div className={styles.container}>
        {children}

        {/* Render connection dots */}
        {dimensions.width > 0 &&
          dimensions.height > 0 &&
          connectionDefinitions.map(def => {
            const isHovered = hoveredPointId === `${nodeId}::${def.id}`;
            const isActive = activePointId === def.id;
            const anchorRef = def.anchorId && anchorRefs ? anchorRefs.get(def.anchorId) : undefined;
            const isInvalid = currentNode
              ? isConnectionInvalid(currentNode, def.id, nodes, nodeBitResolutions)
              : false;

            return (
              <ConnectionDot
                key={def.id}
                id={def.id}
                type={def.type}
                subType={def.subType}
                x={def.x}
                y={def.y}
                parentWidth={dimensions.width}
                parentHeight={dimensions.height}
                dotRadius={dotRadius}
                isHovered={isHovered}
                isActive={isActive}
                isInvalid={isInvalid}
                spacePressed={spacePressed}
                nodeId={nodeId}
                nodeX={x}
                nodeY={y}
                label={def.label}
                onMouseDown={onConnectionMouseDown}
                positionMode={def.positionMode}
                anchorRef={anchorRef}
                anchorAlign={def.anchorAlign}
                anchorVerticalAlign={def.anchorVerticalAlign}
                anchorOffset={def.anchorOffset}
                containerRef={containerRef}
              />
            );
          })}
      </div>
    </div>
  );
}
