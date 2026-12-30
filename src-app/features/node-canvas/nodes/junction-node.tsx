import { hintProps } from '@ui/controls/hint-tooltip';
import React, { useEffect, useRef, useState } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { useTranslation } from '@i18n';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { coverForDrag } from '@ui/drag-cover';
import { isDragFrom } from '@ui/pointer-session';
import { NodeShell } from './node-shell';
import { selectedOutline } from './selected-outline';
import { BaseNode } from './base-node';
import { junctionPortDefs, snapJunctionAngle } from '@shared/domain/junction-ports';
import { type JunctionPort } from '@shared/format/common/junction';
import { JUNCTION_SIZE } from '@shared/format/common/junction';
import { JUNCTION_MIN_SEPARATION, type JunctionDirections } from '@shared/format/common/junction';
import { CopyIndicator } from '@ui/copy-feedback';
import { junctionMenuItems, type JunctionMenuActions } from './junction-menu';
import { useCopyIdItem } from './copy-id-item';
import { documentationItem } from './documentation-item';
import type { CanvasNode } from './types';
import { normalizeAngle } from '@shared/format/common/junction';
import styles from './junction-node.module.scss';
import { themeCssColor } from '@shared/theme/theme';

export interface JunctionDotProps {
  node: CanvasNode & JunctionDirections;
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
  portHover?: (portId: 'in' | 'out', stateOnly?: boolean) => string | undefined;
  zIndex?: number;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
  onAngleChange: (nodeId: string, port: JunctionPort, angle: number) => void;
  menu: JunctionMenuActions;
  /** Its page in the documentation */
  page: string | null;
  onDelete: () => void;
  /** *Turn a quarter* with this shortcut worded beside it, or `null` for none */
  turnKeys?: string[] | null;
  /** The shortcut worded beside *Delete* */
  deleteKeys?: string[];
  /** *Delete*, in the tool's words (e.g. *Delete reroute*) */
  deleteLabel?: string;
  /** Draw the selection outline and expose the direction handles. */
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
  page,
  onDelete,
  onAngleChange,
  turnKeys,
  deleteKeys,
  deleteLabel,
  selected,
  selectedColor,
}: JunctionDotProps) {
  const { t } = useTranslation();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const copyId = useCopyIdItem(
    node.id,
    () => menu.address(node.id),
    () => setMenuAt(null)
  );
  const dotRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ port: JunctionPort; angle: number } | null>(null);
  const activeDrag = useRef<AbortController | null>(null);
  useEffect(() => () => activeDrag.current?.abort(), []);
  const connections = junctionPortDefs({
    angleIn: draft?.port === 'in' ? draft.angle : node.angleIn,
    angleOut: draft?.port === 'out' ? draft.angle : node.angleOut,
  });

  function pointerAngle(e: Pick<PointerEvent, 'clientX' | 'clientY'>) {
    const rect = dotRef.current?.getBoundingClientRect();
    if (!rect) return undefined;
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    return (Math.atan2(y, x) * 180) / Math.PI;
  }

  function startTurn(e: React.PointerEvent<HTMLDivElement>, port: JunctionPort, angle: number) {
    if (spacePressed || e.button !== 0 || activeDrag.current) return;
    const start = pointerAngle(e);
    if (start === undefined) return;
    e.preventDefault();
    e.stopPropagation();

    const other = port === 'in' ? node.angleOut : node.angleIn;
    const pointerId = e.pointerId;
    let lastPointerAngle = start;
    let accumulated = other + normalizeAngle(angle - other);
    let snapped = angle;
    const press = { clientX: e.clientX, clientY: e.clientY };
    const knob = e.currentTarget;
    let uncover: (() => void) | undefined;
    const drag = new AbortController();
    drag.signal.addEventListener('abort', () => uncover?.());
    activeDrag.current = drag;
    setDraft({ port, angle });

    function finish(commit: boolean) {
      drag.abort();
      activeDrag.current = null;
      setDraft(null);
      if (commit) onAngleChange(node.id, port, snapped);
    }

    // The handle moves during the drag, so follow the pointer outside its hit area.
    const options = { signal: drag.signal, capture: true };
    window.addEventListener(
      'pointermove',
      event => {
        if (event.pointerId !== pointerId) return;
        // Released outside the window
        if (!event.buttons) return finish(true);
        if (isDragFrom(press, event)) uncover ??= coverForDrag(knob, 'grabbing');
        const next = pointerAngle(event);
        if (next === undefined) return;
        const delta = normalizeAngle(next - lastPointerAngle + 180) - 180;
        accumulated = Math.max(
          other + JUNCTION_MIN_SEPARATION,
          Math.min(other + 360 - JUNCTION_MIN_SEPARATION, accumulated + delta)
        );
        lastPointerAngle = next;
        snapped = snapJunctionAngle(
          accumulated,
          other,
          isShortcut(event, 'reroute.fine') ? 15 : 45
        );
        setDraft({ port, angle: snapped });
      },
      options
    );
    window.addEventListener(
      'pointerup',
      event => {
        if (event.pointerId === pointerId) finish(true);
      },
      options
    );
    window.addEventListener(
      'pointercancel',
      event => {
        if (event.pointerId === pointerId) finish(false);
      },
      options
    );
    window.addEventListener('blur', () => finish(false), options);
  }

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
            ? selectedOutline(selectedColor ?? themeCssColor('nodeCanvas.junction.line'), '50%')
            : {}),
        } as React.CSSProperties
      }
    >
      <div
        ref={dotRef}
        className={styles.dot}
        data-selected={selected || undefined}
        data-turning={!!draft || undefined}
        style={ground ? ({ '--junction-ground': ground } as React.CSSProperties) : undefined}
        data-junction={node.id}
        onContextMenu={show}
        onMouseDown={e => {
          if (e.button !== 0 || spacePressed) return;
          if ((e.target as Element).closest('[data-point-id], [data-junction-knob]')) return;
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
          portHover={
            portHover ? (def, stateOnly) => portHover(def.id as 'in' | 'out', stateOnly) : undefined
          }
          onDragStart={onDragStart}
          onConnectionMouseDown={onConnectionMouseDown}
        >
          {null}
        </BaseNode>
        {/* The dot has no More button: a copy's check shows in it */}
        <span className={styles.copied} data-node-copied data-export="skip">
          <CopyIndicator>{null}</CopyIndicator>
        </span>
        {draft && (
          <div className={styles.guide} data-junction-guide data-export="skip" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} style={{ transform: `rotate(${i * 45}deg)` }} />
            ))}
          </div>
        )}
        {connections.map(({ id: port, angle }) => {
          return (
            <div
              key={port}
              className={styles.knob}
              data-junction-knob={port}
              data-node-control
              data-export="skip"
              style={{ '--angle': `${angle}deg` } as React.CSSProperties}
              {...hintProps({
                help: t(port === 'in' ? 'ui.junction.turnInput' : 'ui.junction.turnOutput'),
              })}
              onPointerDown={e => startTurn(e, port, angle)}
            />
          );
        })}
      </div>
      {menuAt && (
        <ContextMenu
          open
          anchorEl={virtualAnchor(menuAt)}
          placement="bottom-start"
          onClose={() => setMenuAt(null)}
        >
          {junctionMenuItems(
            key => t(key),
            node.id,
            menu,
            turnKeys ?? null,
            copyId,
            documentationItem(page, () => setMenuAt(null)),
            deleteLabel ?? t('ui.junction.delete'),
            deleteKeys,
            onDelete,
            () => setMenuAt(null)
          )}
        </ContextMenu>
      )}
    </NodeShell>
  );
}
