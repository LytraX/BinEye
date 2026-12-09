/**
 * The free height under a node: how far its bottom may move down before it comes within `gap` of
 * a node below it. A node that grows with its content (the Input's field) grows into that room and
 * scrolls beyond it, so it never covers a node placed under it.
 */
import type { Rect } from '@features/node-canvas/placement/placement';

/** The least distance kept between a grown node and the node under it */
export const FREE_ROOM_GAP = 12;

/**
 * The room under `self` (negative when a node below already reaches into it), or Infinity when
 * nothing lies below. "Below" is a node whose top is lower than `self`'s top and whose span across
 * overlaps `self`'s; a node beside or above it never limits it.
 */
export function freeRoomBelow(self: Rect, others: readonly Rect[], gap = FREE_ROOM_GAP): number {
  let room = Infinity;
  const bottom = self.y + self.height;
  for (const r of others) {
    if (r.y <= self.y) continue;
    if (r.x >= self.x + self.width || r.x + r.width <= self.x) continue;
    room = Math.min(room, r.y - gap - bottom);
  }
  return room;
}
