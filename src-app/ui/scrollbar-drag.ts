/**
 * A press on a scrollbar: its thumb follows the pointer until the release. A press beside the
 * thumb brings the thumb's middle there first.
 */
import type React from 'react';
import { ownerWindowOf } from '@ui/owner-window';
import { coverForDrag } from './drag-cover';
import { trackPointer } from './pointer-session';

export interface ScrollbarDrag {
  track: Element;
  horizontal?: boolean;
  /** The track's length and its thumb's place, in px before any zoom of what the track is in */
  length: number;
  start: number;
  size: number;
  /** The thumb's new start */
  onMove: (start: number) => void;
  onOver?: () => void;
}

export function dragScrollbar(e: React.MouseEvent, drag: ScrollbarDrag) {
  if (e.button !== 0) return;
  const { track, horizontal, length, size, onMove } = drag;
  const rect = track.getBoundingClientRect();
  const scale = (horizontal ? rect.width : rect.height) / length || 1;
  const at = (event: { clientX: number; clientY: number }) =>
    (horizontal ? event.clientX - rect.left : event.clientY - rect.top) / scale;
  const within = (start: number) => Math.max(0, Math.min(length - size, start));

  const pressed = at(e);
  let start = drag.start;
  if (pressed < start || pressed > start + size) {
    start = within(pressed - size / 2);
    onMove(start);
  }
  const held = pressed - start;
  const uncover = coverForDrag(track, 'default');
  trackPointer(
    { onMove: event => onMove(within(at(event) - held)), onEnd: () => undefined },
    () => {
      uncover();
      drag.onOver?.();
    },
    ownerWindowOf(track)
  );
}
