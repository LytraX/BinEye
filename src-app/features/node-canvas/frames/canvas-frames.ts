/** A tool's frames, as the canvas, its minimap and the menus take them, and what they do with one */
import { flushSync } from 'react-dom';
import i18n from 'i18next';
import { LuPanelTop } from 'react-icons/lu';
import { frameAround, framesInDrawOrder } from '@shared/domain/frames';
import {
  FRAME_TITLE_MAX,
  FRAMES_MAX,
  isFrameTitleLong,
  type SheetFrame,
} from '@shared/format/common/frames';
import type { SheetSelection } from '../canvas/selection-keys';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { ShownCanvas } from '../export/shown-canvas';
import { openTitleEditor } from '../nodes/name-editor';
import type { SelectionAction } from '../nodes/selection-actions';
import type { FrameActions } from './frame-store';

/** A stable object */
export interface CanvasFrames {
  /** The shown sheet's, the same list while nothing changes it */
  list: () => readonly SheetFrame[];
  /** Calls `listener` when the list, the frame selected or the sheet shown may have changed */
  subscribe: (listener: () => void) => () => void;
  actions: () => FrameActions;
  selectNodes: (ids: string[]) => void;
  /** Why the shown sheet's can't be changed, in a few words; null: they can */
  readOnly: () => string | null;
  canvas: ShownCanvas;
}

/**
 * Opens the editor of a frame's title, under it, once the title is in view. A press elsewhere takes
 * the text, as Enter does
 */
export function renameFrame(frames: CanvasFrames, id: string): void {
  const { engine } = frames.canvas;
  const title = engine
    ?.getContainer()
    ?.querySelector<HTMLElement>(`[data-node-canvas-frame="${id}"] [data-node-canvas-frame-title]`);
  if (!engine || !title) return;
  engine.revealElement(title);
  openTitleEditor(title, {
    value: frames.list().find(frame => frame.id === id)?.title ?? '',
    placeholder: i18n.t('ui.frames.titleHere'),
    popperProps: { placement: 'bottom-start' },
    onName(text) {
      // Another sheet is shown: its frame of the same id is another one
      if (!title.isConnected) return null;
      if (isFrameTitleLong(text)) return i18n.t('ui.frames.titleLong', { max: FRAME_TITLE_MAX });
      frames.actions().changeFrame(id, 'renameFrame', { title: text });
      return null;
    },
  });
}

/** *Frame*: a new one around the nodes, its title open for typing */
export function frameAction(ids: readonly string[], frames: CanvasFrames): SelectionAction {
  const readOnly = frames.readOnly();
  const full = frames.list().length >= FRAMES_MAX;
  const why = readOnly ?? (full ? i18n.t('ui.frames.full', { max: FRAMES_MAX }) : null);
  const label = i18n.t('ui.frames.frame');
  return {
    id: 'frame',
    label,
    bar: { label, icon: LuPanelTop, worded: true },
    refused: why === null ? undefined : { detail: why },
    run() {
      const rects = frames.canvas.engine?.getNodeRects();
      const room = rects && frameAround(ids, rects, frames.list());
      if (!room) return;
      // Drawn before its title is asked for
      const id = flushSync(() => frames.actions().addFrame(room.place, room.others));
      if (id !== null) renameFrame(frames, id);
    },
  };
}

/** The frame selected, as the sheet's keys take a selection; null while none is */
export function frameSelection(frames: CanvasFrames, refuse?: () => void): SheetSelection | null {
  const { selectedFrame: id, selectFrame, removeFrame } = frames.actions();
  if (id === null) return null;
  return {
    selected: [id],
    clear: () => selectFrame(null),
    remove: () => removeFrame(id),
    rename() {
      if (frames.readOnly() === null) renameFrame(frames, id);
      else refuse?.();
      return true;
    },
    turn: () => false,
  };
}

/** The frames as they're drawn, back to front, where the canvas has them now */
export function drawnFrames(engine: NodeCanvasEngine, frames: CanvasFrames): SheetFrame[] {
  const places = new Map(engine.getFrameRects().map(place => [place.id, place]));
  return framesInDrawOrder(frames.list()).map(frame => ({ ...frame, ...places.get(frame.id) }));
}
