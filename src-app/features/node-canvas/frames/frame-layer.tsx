/**
 * A sheet's frames, under its wires and its nodes. Only a frame's title and its edges take the
 * pointer: inside it the canvas is as it is without one.
 */
import React, { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { frameColour, framesInDrawOrder, type FrameEdge } from '@shared/domain/frames';
import type { SheetFrame } from '@shared/format/common/frames';
import { themeCssColor } from '@shared/theme/theme';
import type { CopyingSheet } from '../canvas/copy-nodes';
import { useNodeCanvasEngine } from '../engine/engine-context';
import { selectedOutline } from '../nodes/selected-outline';
import { renameFrame, type CanvasFrames } from './canvas-frames';
import { FrameMenu } from './frame-menu';
import styles from './frame-layer.module.scss';
import type { FrameGestures } from './use-frame-gestures';

const EDGES: readonly FrameEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

interface FrameViewProps extends FrameGestures {
  frame: SheetFrame;
  /** The outline's colour, while the frame is selected */
  selected?: string;
  spacePressed: boolean;
  onRename: (id: string) => void;
  onMenu: (id: string, at: { x: number; y: number }) => void;
}

const FrameView = memo(function FrameView({
  frame,
  selected,
  spacePressed,
  onBarDown,
  onEdgeDown,
  onRename,
  onMenu,
}: FrameViewProps) {
  const engine = useNodeCanvasEngine();
  const root = useRef<HTMLDivElement>(null);
  const { id, title, x, y, width, height } = frame;

  useLayoutEffect(() => {
    return root.current ? engine.attachFrame(id, root.current) : undefined;
  }, [engine, id]);
  useLayoutEffect(() => {
    engine.setFramePlaces([{ id, x, y, width, height }]);
  }, [engine, id, x, y, width, height]);

  return (
    <div
      ref={root}
      className={styles.frame}
      style={
        {
          '--frame-colour': themeCssColor(`nodeCanvas.colourLines.${frameColour(frame)}`),
        } as React.CSSProperties
      }
      data-node-canvas-frame={id}
      data-selected={selected !== undefined || undefined}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        onMenu(id, { x: e.clientX, y: e.clientY });
      }}
    >
      <div
        className={styles.box}
        style={
          selected
            ? { ...selectedOutline(selected), outlineWidth: 'max(1.5px, 1px / var(--zoom))' }
            : undefined
        }
      >
        <div
          className={styles.bar}
          style={spacePressed ? { cursor: 'grab' } : undefined}
          onMouseDown={e => onBarDown(e, id)}
          onDoubleClick={() => onRename(id)}
        >
          <span className={styles.title} data-node-canvas-frame-title="">
            {title}
          </span>
        </div>
        {EDGES.map(edge => (
          <div
            key={edge}
            className={styles.edge}
            data-edge={edge}
            onMouseDown={e => onEdgeDown(e, id, edge)}
          />
        ))}
      </div>
    </div>
  );
});

interface FrameLayerProps {
  frames: CanvasFrames;
  copying?: CopyingSheet;
  gestures: FrameGestures;
  sheetKey: string | number;
  /** The outline of what is selected */
  selectionColor: string;
  spacePressed: boolean;
  /** The sheet is read-only: called for an edit tried */
  onRefused?: () => void;
}

export function FrameLayer({
  frames,
  copying,
  gestures,
  sheetKey,
  selectionColor,
  spacePressed,
  onRefused,
}: FrameLayerProps) {
  const list = useSnapshot(frames.subscribe, frames.list);
  const selected = useSnapshot(frames.subscribe, () => frames.actions().selectedFrame);
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const openMenu = useCallback((id: string, at: { x: number; y: number }) => {
    setMenu({ id, at });
  }, []);
  const rename = useCallback(
    (id: string) => {
      if (onRefused) onRefused();
      else renameFrame(frames, id);
    },
    [frames, onRefused]
  );
  const menuFrame = menu && list.find(frame => frame.id === menu.id);

  return (
    <>
      {framesInDrawOrder(list).map(frame => (
        <FrameView
          key={`${sheetKey}:${frame.id}`}
          frame={frame}
          selected={frame.id === selected ? selectionColor : undefined}
          spacePressed={spacePressed}
          onRename={rename}
          onMenu={openMenu}
          {...gestures}
        />
      ))}
      {menu && menuFrame && (
        <FrameMenu
          frame={menuFrame}
          frames={frames}
          copying={copying}
          at={menu.at}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
