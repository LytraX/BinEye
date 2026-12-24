/**
 * What the canvas asks of a tool's store for its sheet's frames (domain/frames.ts), as
 * `SelectionStore` is for its nodes. One frame is selected at a time, and never with a node.
 */
import type { SheetFrame } from '@shared/format/common/frames';
import type { FrameChange, FramePlace } from '@shared/domain/frames';
import type { Rect } from '@shared/domain/placement';
import type { NodeMove } from '../canvas/use-node-drag';

/** What a change makes of a frame, as the tools' histories name it */
export type FrameChangeAction = 'renameFrame' | 'colourFrame' | 'resizeFrame';
export type FrameEdit = FrameChangeAction | 'addFrame' | 'moveFrame' | 'removeFrame';

const FRAME_EDITS: ReadonlySet<string> = new Set<FrameEdit>([
  'addFrame',
  'renameFrame',
  'colourFrame',
  'resizeFrame',
  'moveFrame',
  'removeFrame',
]);
export const isFrameEdit = (action: string): action is FrameEdit => FRAME_EDITS.has(action);

/** Each edit is one change of the sheet, and one step to undo */
export interface FrameActions {
  selectedFrame: string | null;
  /** A new frame, selected, and the frames that grow for it; null when it can't be made */
  addFrame: (place: Rect, others?: readonly FramePlace[]) => string | null;
  changeFrame: (id: string, action: FrameChangeAction, change: FrameChange) => void;
  /** Frames to new places, with the nodes that go with them */
  moveFrames: (places: readonly FramePlace[], nodes: readonly NodeMove[]) => void;
  /** Takes the frame away, never what is in it */
  removeFrame: (id: string) => void;
  /** Selects a frame, and no node; null: none */
  selectFrame: (id: string | null) => void;
}

interface Selected {
  selected: readonly string[];
  selectedFrame: string | null;
  frames: readonly SheetFrame[];
}

/** Whether a store's change leaves its frame selected: it's still there, and no node was selected */
export function frameStaysSelected(next: Selected, previous: Selected): boolean {
  return (
    (next.selected.length === 0 || next.selected === previous.selected) &&
    next.frames.some(frame => frame.id === next.selectedFrame)
  );
}
