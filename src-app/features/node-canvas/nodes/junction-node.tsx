/**
 * The junction node as the shared canvas draws it (task 160): a dot with its two sockets on the
 * ring, nothing else — no bar, no title, no controls. A press on its body moves it like any
 * node's press; a plain click selects it, as it selects any node; only a **right-click** opens
 * its menu (task 160 fix 1: a plain click opened it before, and that press-then-menu fight made
 * both the move and the menu's actions impossible). The menu turns the dot a quarter, says which
 * side its input and its output sit on, and deletes it (which dissolves it — the wires that
 * passed through carry on). A tool draws it through `JunctionDot` and supplies the menu's
 * actions; every tool's junctions look the same because this is the only thing that draws them.
 */
import React, { useState } from 'react';
import { type TranslationKey, useTranslation } from '@i18n';
import { ContextMenu } from '@ui/menu';
import { NodeShell } from './node-shell';
import { BaseNode } from './base-node';
import { JUNCTION_SIZE, junctionPortDefs, type JunctionSides } from './junction';
import { junctionMenuItems, type JunctionMenuActions } from './junction-menu';
import type { CanvasNode } from './types';
import type { PortSide } from '../geometry/ports';
import styles from './junction-node.module.scss';

export interface JunctionDotProps {
  node: CanvasNode & { sideIn: PortSide; sideOut: PortSide };
  /** The canvas node handlers (drag the dot, drag its wires) */
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onConnectionMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: 'transmitter' | 'receiver',
    label?: string
  ) => void;
  spacePressed: boolean;
  hoveredPointId: string | null;
  activePortKey: string | null;
  invalidPorts: ReadonlySet<string>;
  /** The ports that have a wire (faded without one, as every port is); absent: all wired */
  wiredPorts?: ReadonlySet<string>;
  /** The dot's own ground: its sockets are drawn out of it (a tool's node background) */
  ground?: string;
  /** A port's tooltip in words (the tool's hover); the junction's sockets take one like any port */
  portHover?: (portId: 'in' | 'out') => string | undefined;
  zIndex?: number;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
  /** The menu's actions: turn the dot, move a side, delete it (the tool dissolves it) */
  menu: JunctionMenuActions;
  onDelete: () => void;
  /** *Turn a quarter* with this shortcut worded beside it, or `null` for none */
  turnKeys?: string[] | null;
  /** *Delete*, in the tool's words (e.g. *Delete reroute*) */
  deleteLabel?: string;
  /** Selected: the canvas's quiet outline around the dot (task 160 fix 1), in the tool's colour */
  selected?: boolean;
  /** That outline's colour (`selected` only); the canvas's own line when the tool names none */
  selectedColor?: string;
}

export function JunctionDot({
  node,
  onDragStart,
  onConnectionMouseDown,
  spacePressed,
  hoveredPointId,
  activePortKey,
  invalidPorts,
  wiredPorts,
  ground,
  portHover,
  zIndex,
  onClick,
  menu,
  onDelete,
  turnKeys,
  deleteLabel,
  selected,
  selectedColor,
}: JunctionDotProps) {
  const { t } = useTranslation();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const sides: JunctionSides = { in: node.sideIn, out: node.sideOut };
  const connections = junctionPortDefs(sides);

  const show = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={
        {
          width: `${JUNCTION_SIZE}px`,
          height: `${JUNCTION_SIZE}px`,
          ...(selected
            ? {
                outline: `1.5px solid ${selectedColor ?? 'var(--node-accent-color, #64748b)'}`,
                outlineOffset: '3px',
                borderRadius: '50%',
              }
            : {}),
        } as React.CSSProperties
      }
    >
      <div
        className={styles.dot}
        style={ground ? ({ '--junction-ground': ground } as React.CSSProperties) : undefined}
        data-junction={node.id}
        onContextMenu={show}
        onMouseDown={e => {
          // The body moves the dot, as any node's press moves it (task 160 fix 1). A socket's
          // press drags a wire instead, and Space leaves the press for the pan; the canvas's
          // own handler repeats both guards, and stops the press here once it takes it
          if (e.button !== 0 || spacePressed) return;
          if ((e.target as Element).closest('[data-point-id]')) return;
          onDragStart(e, node.id);
        }}
      >
        <BaseNode
          nodeId={node.id}
          spacePressed={spacePressed}
          connectionDefinitions={connections}
          hoveredPointId={hoveredPointId}
          activePortKey={activePortKey}
          invalidPorts={invalidPorts}
          wiredPorts={wiredPorts}
          portGround={ground}
          portHover={portHover ? def => portHover(def.id as 'in' | 'out') : undefined}
          onDragStart={onDragStart}
          onConnectionMouseDown={onConnectionMouseDown}
        >
          {null}
        </BaseNode>
      </div>
      {menuAt && (
        <ContextMenu
          open
          anchorEl={
            {
              getBoundingClientRect: () =>
                ({
                  x: menuAt.x,
                  y: menuAt.y,
                  left: menuAt.x,
                  top: menuAt.y,
                  right: menuAt.x,
                  bottom: menuAt.y,
                  width: 0,
                  height: 0,
                  toJSON: () => ({}),
                }) as DOMRect,
            } as unknown as HTMLElement
          }
          placement="bottom-start"
          onClose={() => setMenuAt(null)}
        >
          {junctionMenuItems(
            (key: string) => t(key as TranslationKey),
            node.id,
            sides,
            menu,
            turnKeys ?? null,
            deleteLabel ?? t('ui.junction.delete'),
            onDelete,
            () => setMenuAt(null)
          )}
        </ContextMenu>
      )}
    </NodeShell>
  );
}
