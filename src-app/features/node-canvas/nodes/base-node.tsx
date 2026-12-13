import React, { ReactNode, useMemo, useRef, useLayoutEffect, useState, useCallback } from 'react';
import cc from 'classcat';
import { ConnectionPointDefinition, PortType, twinPortId } from '../geometry/ports';
import { portKey } from '../graph/edges';
import { useNodeCanvasEngine, useNodeLayout } from '../engine/engine-context';
import { ConnectionDot } from '../ui/connection-dot';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useTranslation } from 'react-i18next';
import type { NodeBodyOptions } from '../engine/node-canvas-engine';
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
  layoutPorts?: NodeBodyOptions['layoutPorts'];
  // Keys (`portKey`) of this node's ports whose connection is invalid
  invalidPorts: ReadonlySet<string>;
  /**
   * The ids of this node's ports that have a wire: drawn at full strength, the others
   * faded. Absent, every port at full strength
   */
  wiredPorts?: ReadonlySet<string>;
  /** The node's ground (a plain colour): a free port's colour is mixed with it */
  portGround?: string;
  /**
   * A port's hover in words, in place of its `description`, asked when the pointer
   * reaches the port, so it says what the sheet has then
   */
  portHover?: (def: ConnectionPointDefinition) => string | undefined;
  /**
   * Twin sockets (a tool turns them on): every port gets a second dot, an input's on the node's
   * top edge, an output's on its bottom edge. `wired` is the ids of the ports whose twin has a
   * wire: those twins always show; the others show faintly while the node is hovered, and fully
   * on the node a dragged wire is near. Absent, no twins
   */
  twinSockets?: {
    wired: ReadonlySet<string>;
    /** The header title's text bounds, for placing input twins around it. */
    titleRef?: React.RefObject<HTMLElement | null>;
    /** The header's buttons at each end, for leaving them free where the twins fit beside them */
    inset?: number;
  };
}

const NO_TWINS: ReadonlySet<string> = new Set();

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
  layoutPorts,
  invalidPorts,
  wiredPorts,
  portGround,
  portHover,
  twinSockets,
}: BaseNodeProps) {
  const engine = useNodeCanvasEngine();
  const { t } = useTranslation();
  const bodyRef = useRef<HTMLDivElement>(null);
  const layout = useNodeLayout(nodeId);
  const descriptions = useMemo(
    () => new Map(connectionDefinitions.map(def => [def.id, def.description])),
    [connectionDefinitions]
  );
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

  const twins = twinSockets !== undefined;
  const titleRef = twinSockets?.titleRef;
  const twinInset = twinSockets?.inset;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    return engine.attachNodeBody(nodeId, body, connectionDefinitions, anchorRefs, {
      twins,
      title: titleRef?.current,
      twinHitWidth: dotRadius * 3,
      twinInset,
      layoutPorts,
    });
  }, [
    engine,
    nodeId,
    connectionDefinitions,
    anchorRefs,
    twins,
    titleRef,
    dotRadius,
    twinInset,
    layoutPorts,
  ]);

  // The socket the pointer is on: the port's other socket and its row are lit with it
  const [linked, setLinked] = useState<{ id: string; twin: boolean } | null>(null);
  const onSideLink = useCallback(
    (id: string, on: boolean) =>
      setLinked(current =>
        on ? { id, twin: false } : current?.id === id && !current.twin ? null : current
      ),
    []
  );
  const onTwinLink = useCallback(
    (id: string, on: boolean) =>
      setLinked(current =>
        on ? { id, twin: true } : current?.id === id && current.twin ? null : current
      ),
    []
  );
  const linkedAnchor = linked
    ? connectionDefinitions.find(d => d.id === linked.id)?.anchorId
    : undefined;
  useLayoutEffect(() => {
    const anchor = linkedAnchor ? anchorRefs?.get(linkedAnchor)?.current : null;
    if (!anchor) return;
    const markedRow = anchor.closest('[data-node-canvas-port-row]');
    const row = bodyRef.current?.contains(markedRow) && markedRow ? markedRow : anchor;
    row.setAttribute('data-node-canvas-port-linked', '');
    return () => row.removeAttribute('data-node-canvas-port-linked');
  }, [linkedAnchor, anchorRefs]);
  const wiredTwins = twinSockets?.wired ?? NO_TWINS;

  return (
    <div ref={bodyRef} className={styles.root}>
      <div className={styles.container}>
        {children}

        {/* Connection dots, positioned from the engine's measured port offsets */}
        {layout &&
          connectionDefinitions.map(def => {
            const port = layout.ports.get(def.id);
            if (!port || port.hidden) return null;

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
                showHoverHint={def.showHoverHint}
                hover={hoverOf}
                invalidDescription={def.invalidDescription}
                {...(twins
                  ? { isLinked: linked?.id === def.id && linked.twin, onLinkChange: onSideLink }
                  : {})}
                onMouseDown={onConnectionMouseDown}
              />
            );
          })}

        {layout?.bundles?.map(bundle => {
          const names = () =>
            bundle.ports
              .map(id => {
                const description = descriptions.get(id);
                return description ? t(description.key, description.values ?? {}) : id;
              })
              .join(', ');
          return (
            <span
              key={bundle.id}
              className={styles.portBundle}
              data-port-bundle={bundle.id}
              data-port-count={bundle.ports.length}
              style={{ top: bundle.y - layout.bodyY }}
              tabIndex={0}
              aria-label={names()}
              onMouseDown={event => event.stopPropagation()}
            >
              <span aria-hidden className={styles.bundleDot} />
              <span aria-hidden>{bundle.ports.length}</span>
              <HoverHint hint={names} placement="right" />
            </span>
          );
        })}

        {/* Twin sockets: shown by their wire, the node's hover or a dragged wire near it */}
        {layout &&
          twins &&
          connectionDefinitions.map(def => {
            const port = layout.ports.get(twinPortId(def.id));
            if (!port || def.hidden) return null;
            const pointKey = portKey({ node: nodeId, port: def.id });
            const wired = wiredTwins.has(def.id);
            return (
              <div
                key={`twin:${def.id}`}
                className={cc([styles.twin, (wired || linked?.id === def.id) && styles.twinShown])}
                data-twin-side={def.type}
                data-twin-wired={wired ? '' : undefined}
                // A twin that shows only by hover isn't the sheet's: the export has the wired ones
                data-export={wired ? undefined : 'skip'}
              >
                <ConnectionDot
                  id={def.id}
                  twin
                  type={def.type}
                  subType={def.subType}
                  glyph={def.glyph}
                  wired={wired}
                  ground={portGround}
                  stacked={def.stacked}
                  left={port.x - layout.bodyX}
                  top={port.y - layout.bodyY}
                  relX={port.relX}
                  dotRadius={dotRadius}
                  isHovered={hoveredPointId === pointKey}
                  isActive={activePortKey === pointKey}
                  isInvalid={invalidPorts.has(pointKey)}
                  isLinked={linked?.id === def.id && !linked.twin}
                  onLinkChange={onTwinLink}
                  spacePressed={spacePressed}
                  nodeId={nodeId}
                  description={def.description}
                  hover={hoverOf}
                  invalidDescription={def.invalidDescription}
                  onMouseDown={onConnectionMouseDown}
                />
              </div>
            );
          })}
      </div>
    </div>
  );
}
