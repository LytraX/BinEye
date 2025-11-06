import React, { ReactNode, useRef, useEffect, useState } from 'react';
import { CalculatorConnectionPointType } from '@shared/tools/words/domain/blocks';
import { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import { useNodeDimensions } from '../../contexts/node-dimensions-context';
import { ConnectionDot } from '../../components/connection-dot';

export interface BaseNodeProps {
  nodeId: string;
  x: number; // World coordinates
  y: number; // World coordinates
  zoom: number;
  pan: { x: number; y: number };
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
}

export function BaseNode({
  nodeId,
  x,
  y,
  zoom,
  pan,
  spacePressed,
  connectionDefinitions,
  hoveredPointId,
  activePointId,
  dotRadius = 6,
  children,
  onConnectionMouseDown,
}: BaseNodeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const { setNodeDimensions } = useNodeDimensions();

  useEffect(() => {
    if (containerRef.current) {
      const updateDimensions = () => {
        if (containerRef.current) {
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
  }, [zoom, nodeId, setNodeDimensions]);

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
      }}
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
        }}
      >
        {children}

        {/* Render connection dots */}
        {dimensions.width > 0 &&
          dimensions.height > 0 &&
          connectionDefinitions.map(def => {
            const isHovered = hoveredPointId === `${nodeId}::${def.id}`;
            const isActive = activePointId === def.id;

            return (
              <ConnectionDot
                key={def.id}
                id={def.id}
                type={def.type}
                x={def.x}
                y={def.y}
                parentWidth={dimensions.width}
                parentHeight={dimensions.height}
                dotRadius={dotRadius}
                isHovered={isHovered}
                isActive={isActive}
                spacePressed={spacePressed}
                nodeId={nodeId}
                zoom={zoom}
                pan={pan}
                nodeX={x}
                nodeY={y}
                label={def.label}
                onMouseDown={onConnectionMouseDown}
              />
            );
          })}
      </div>
    </div>
  );
}
