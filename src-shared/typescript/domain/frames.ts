/**
 * What a frame does on a sheet, for the canvas, an agent's edits and *Arrange* alike: the place it
 * takes around nodes, what is inside it, and the list's changes. Pure; the nodes come as their
 * rects by id, as they're drawn or as they're estimated.
 *
 * What is inside is told from the places at that moment and kept nowhere: a node whose centre is in
 * the frame, and a frame wholly in it.
 */
import { COLOUR_NAMES, colourNameOf, type ColourName } from '@shared/format/common/colour-names';
import {
  cleanFrameTitle,
  FRAME_MIN_HEIGHT,
  FRAME_MIN_WIDTH,
  FRAMES_MAX,
  type SheetFrame,
} from '@shared/format/common/frames';
import { sameData } from '@shared/utils/same-data';
import type { Rect } from './placement';

/** The room between a frame's edges and what it's put around */
export const FRAME_PADDING = 24;
/** The height of the title's bar, at the top inside the frame */
export const FRAME_BAR_HEIGHT = 28;

export type NodeRects = ReadonlyMap<string, Rect>;

/** What tells where a frame is: the document's own, or the canvas's while one is dragged */
type Placed = Pick<SheetFrame, 'id'> & Rect;

/** The frame's colour as this build draws it */
export const frameColour = (frame: Pick<SheetFrame, 'colour'>): ColourName =>
  colourNameOf(frame.colour) ?? COLOUR_NAMES[0];

export function nodesInFrame(frame: Rect, nodes: NodeRects): string[] {
  const inside: string[] = [];
  for (const [id, { x, y, width, height }] of nodes) {
    const cx = x + width / 2;
    const cy = y + height / 2;
    if (
      cx >= frame.x &&
      cx <= frame.x + frame.width &&
      cy >= frame.y &&
      cy <= frame.y + frame.height
    )
      inside.push(id);
  }
  return inside;
}

const holds = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** The other frames wholly inside one */
export function framesInFrame<F extends Placed>(frame: Placed, frames: readonly F[]): F[] {
  return frames.filter(f => f.id !== frame.id && holds(frame, f));
}

/** Larger frames first, so a smaller one is drawn over the one it lies in */
export function framesInDrawOrder(frames: readonly SheetFrame[]): SheetFrame[] {
  return [...frames].sort((a, b) => b.width * b.height - a.width * a.height);
}

/**
 * The frames that go where `nodes` go: those whose nodes are all among them, with the frames
 * without nodes that lie in one of those
 */
export function framesOfNodes<F extends Placed>(
  frames: readonly F[],
  rects: NodeRects,
  nodes: ReadonlySet<string>
): F[] {
  const inside = new Map(frames.map(frame => [frame, nodesInFrame(frame, rects)]));
  const full = frames.filter(frame => {
    const ids = inside.get(frame) ?? [];
    return ids.length > 0 && ids.every(id => nodes.has(id));
  });
  return frames.filter(
    frame =>
      full.includes(frame) ||
      (!inside.get(frame)?.length && full.some(outer => framesInFrame(outer, [frame]).length))
  );
}

function around(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const left = Math.min(...rects.map(r => r.x));
  const top = Math.min(...rects.map(r => r.y));
  const x = Math.floor(left - FRAME_PADDING);
  const y = Math.floor(top - FRAME_PADDING - FRAME_BAR_HEIGHT);
  const right = Math.max(...rects.map(r => r.x + r.width)) + FRAME_PADDING;
  const bottom = Math.max(...rects.map(r => r.y + r.height)) + FRAME_PADDING;
  return {
    x,
    y,
    width: Math.max(FRAME_MIN_WIDTH, Math.ceil(right) - x),
    height: Math.max(FRAME_MIN_HEIGHT, Math.ceil(bottom) - y),
  };
}

/** The place of a new frame around nodes and the frames that go with them; null without nodes */
export function frameAround(
  nodes: Iterable<string>,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): Rect | null {
  const chosen = new Set(nodes);
  const own = [...chosen].flatMap(id => rects.get(id) ?? []);
  return own.length ? around([...own, ...framesOfNodes(frames, rects, chosen)]) : null;
}

/** *Fit to its nodes*: the place around what is in the frame; null when no node is */
export function fittedFrame(
  frame: SheetFrame,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): Rect | null {
  const own = nodesInFrame(frame, rects).flatMap(id => rects.get(id) ?? []);
  return own.length ? around([...own, ...framesInFrame(frame, frames)]) : null;
}

/**
 * The frames after nodes were placed anew: each around what was in it `before`, where any of that
 * went elsewhere. One without nodes stays where it is, and the list is the same one when all do
 */
export function refittedFrames(
  frames: readonly SheetFrame[],
  before: NodeRects,
  after: NodeRects
): readonly SheetFrame[] {
  const placed = new Map(frames.map(f => [f.id, f]));
  // The inner ones first: an outer one goes around their new places
  for (const frame of framesInDrawOrder(frames).reverse()) {
    const own = nodesInFrame(frame, before).flatMap(id => after.get(id) ?? []);
    if (!own.length) continue;
    const stayed = (id: string) => {
      const [was, now] = [before.get(id), after.get(id)];
      return was?.x === now?.x && was?.y === now?.y;
    };
    if (nodesInFrame(frame, before).every(stayed)) continue;
    const inner = framesInFrame(frame, frames).filter(f => nodesInFrame(f, before).length);
    const place = around([...own, ...inner.flatMap(f => placed.get(f.id) ?? [])]);
    if (place) placed.set(frame.id, { ...frame, ...place });
  }
  const next = frames.map(f => placed.get(f.id) ?? f);
  return next.some((f, k) => !sameData(f, frames[k])) ? next : frames;
}

/** An id none of the sheet's frames has */
export function nextFrameId(frames: readonly SheetFrame[]): string {
  const ids = new Set(frames.map(f => f.id));
  let k = frames.length + 1;
  while (ids.has(`f${k}`)) k++;
  return `f${k}`;
}

/** The colour after the last frame's, the first one for a sheet's first frame */
export function nextFrameColour(frames: readonly SheetFrame[]): ColourName {
  const last = frames.at(-1);
  const at = last ? COLOUR_NAMES.indexOf(frameColour(last)) : -1;
  return COLOUR_NAMES[(at + 1) % COLOUR_NAMES.length];
}

const rounded = ({ x, y, width, height }: Rect): Rect => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.max(FRAME_MIN_WIDTH, Math.round(width)),
  height: Math.max(FRAME_MIN_HEIGHT, Math.round(height)),
});

/** The list with one more frame; null when the sheet has as many as it can */
export function withFrame(
  frames: readonly SheetFrame[],
  rect: Rect,
  look: { title?: string; colour?: string } = {}
): { frames: SheetFrame[]; frame: SheetFrame } | null {
  if (frames.length >= FRAMES_MAX) return null;
  const title = cleanFrameTitle(look.title ?? '');
  const frame: SheetFrame = {
    id: nextFrameId(frames),
    ...(title ? { title } : {}),
    colour: look.colour ?? nextFrameColour(frames),
    ...rounded(rect),
  };
  return { frames: [...frames, frame], frame };
}

export interface FrameChange {
  /** An empty one takes the title away */
  title?: string;
  colour?: string;
  place?: Rect;
}

/** The list with one frame changed; the same list when it already is so, or has no such frame */
export function withFrameChanged(
  frames: readonly SheetFrame[],
  id: string,
  { title, colour, place }: FrameChange
): readonly SheetFrame[] {
  const at = frames.findIndex(f => f.id === id);
  if (at < 0) return frames;
  const was = frames[at];
  const next: SheetFrame = {
    ...was,
    ...(colour !== undefined ? { colour } : {}),
    ...(place ? rounded(place) : {}),
  };
  if (title !== undefined) {
    const clean = cleanFrameTitle(title);
    if (clean) next.title = clean;
    else delete next.title;
  }
  const same =
    was.title === next.title &&
    was.colour === next.colour &&
    was.x === next.x &&
    was.y === next.y &&
    was.width === next.width &&
    was.height === next.height;
  if (same) return frames;
  return frames.map((f, k) => (k === at ? next : f));
}

export interface FramePlace {
  id: string;
  x: number;
  y: number;
}

/** The list with some frames at other places; the same list when none moved */
export function withFramesMoved(
  frames: readonly SheetFrame[],
  places: readonly FramePlace[]
): readonly SheetFrame[] {
  const at = new Map(places.map(p => [p.id, p]));
  let moved = false;
  const next = frames.map(f => {
    const to = at.get(f.id);
    if (!to || (to.x === f.x && to.y === f.y)) return f;
    moved = true;
    return { ...f, x: to.x, y: to.y };
  });
  return moved ? next : frames;
}

export function withoutFrame(frames: readonly SheetFrame[], id: string): readonly SheetFrame[] {
  const next = frames.filter(f => f.id !== id);
  return next.length === frames.length ? frames : next;
}

export type FrameEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** The place of a frame whose edge or corner moved by `dx`, `dy`: the other edges stay */
export function resizedFrame(frame: Rect, edge: FrameEdge, dx: number, dy: number): Rect {
  let { x, y, width, height } = frame;
  if (edge.includes('e')) width = Math.max(FRAME_MIN_WIDTH, width + dx);
  if (edge.includes('s')) height = Math.max(FRAME_MIN_HEIGHT, height + dy);
  if (edge.includes('w')) {
    const right = x + width;
    x = Math.min(x + dx, right - FRAME_MIN_WIDTH);
    width = right - x;
  }
  if (edge.includes('n')) {
    const bottom = y + height;
    y = Math.min(y + dy, bottom - FRAME_MIN_HEIGHT);
    height = bottom - y;
  }
  return { x, y, width, height };
}
