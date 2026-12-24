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
import { findFreeNear, type Rect } from './placement';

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

function isInFrame(frame: Rect, { x, y, width, height }: Rect): boolean {
  const cx = x + width / 2;
  const cy = y + height / 2;
  return (
    cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height
  );
}

export const nodesInFrame = (frame: Rect, nodes: NodeRects): string[] =>
  [...nodes].flatMap(([id, node]) => (isInFrame(frame, node) ? id : []));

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
 * The frames that go where `nodes` go: those whose nodes are all among them (`some`: any of them),
 * with the frames without nodes that lie in one of those
 */
export function framesOfNodes<F extends Placed>(
  frames: readonly F[],
  rects: NodeRects,
  nodes: ReadonlySet<string>,
  some = false
): F[] {
  const inside = new Map(frames.map(frame => [frame, nodesInFrame(frame, rects)]));
  const full = frames.filter(frame => {
    const ids = inside.get(frame) ?? [];
    return some ? ids.some(id => nodes.has(id)) : ids.length > 0 && ids.every(id => nodes.has(id));
  });
  return frames.filter(
    frame =>
      full.includes(frame) ||
      (!inside.get(frame)?.length && full.some(outer => framesInFrame(outer, [frame]).length))
  );
}

type Size = Pick<Rect, 'width' | 'height'>;

/** Whether a node is in the frames that the one at `was` is in, and in no other */
const inSameFrames = (frames: readonly Rect[], was: Rect) => (now: Rect) =>
  frames.every(frame => isInFrame(frame, now) === isInFrame(frame, was));

/** Where a node goes in another's place, to be in the same frames: its corner, else its middle */
export function inPlaceOf(
  was: Rect,
  size: Size,
  frames: readonly Rect[]
): { x: number; y: number } {
  const { x, y } = was;
  if (inSameFrames(frames, was)({ x, y, ...size })) return { x, y };
  return { x: x + (was.width - size.width) / 2, y: y + (was.height - size.height) / 2 };
}

/** `inPlaceOf`, at a free place near it where there is one in the same frames */
export function freeInPlaceOf(
  was: Rect,
  size: Size,
  frames: readonly Rect[],
  taken: readonly Rect[]
): { x: number; y: number } {
  const same = inSameFrames(frames, was);
  // Nodes in a frame may stand closer together than new ones are placed
  const margin = frames.some(frame => isInFrame(frame, was)) ? 0 : undefined;
  const suits = (x: number, y: number) => same({ x, y, ...size });
  const { x, y } = findFreeNear(size, taken, was, { margin, suits });
  return suits(x, y) ? { x, y } : inPlaceOf(was, size, frames);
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

const isSubset = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size <= b.size && [...a].every(id => b.has(id));

/** The frames with the nodes in each, the inner ones first: with fewer nodes, else smaller */
const outwards = (frames: readonly SheetFrame[], rects: NodeRects) =>
  frames
    .map(frame => ({ frame, own: new Set(nodesInFrame(frame, rects)) }))
    .sort(
      (a, b) =>
        a.own.size - b.own.size || a.frame.width * a.frame.height - b.frame.width * b.frame.height
    );

/** Whether `inner` leaves the title's bar and every edge of `outer` free */
const leavesFree = (outer: Rect, inner: Rect) =>
  inner.x > outer.x &&
  inner.y >= outer.y + FRAME_BAR_HEIGHT &&
  inner.x + inner.width < outer.x + outer.width &&
  inner.y + inner.height < outer.y + outer.height;

const hull = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

const titlesMeet = (a: Rect, b: Rect) =>
  Math.abs(a.y - b.y) < FRAME_BAR_HEIGHT && a.x < b.x + b.width && b.x < a.x + a.width;

/**
 * `place`, larger where its title would lie over that of a frame with some of the same nodes: around
 * a frame wholly in it, else with its top above it and without a side in common
 */
function clearOf(close: Rect, frames: readonly Rect[]): Rect {
  let place = close;
  const right = (rect: Rect) => rect.x + rect.width;
  const meets = (at: Rect, f: Rect) => {
    if (holds(at, f)) return !leavesFree(at, f);
    const alongside = at.x === f.x || right(at) === right(f);
    return titlesMeet(at, f) || (alongside && titlesMeet(close, f));
  };
  for (;;) {
    const at = place;
    const met = frames.find(f => meets(at, f));
    const room = met && around([met]);
    if (!room) return at;
    const x = holds(at, met) || at.x === met.x ? room.x : at.x;
    const end = holds(at, met) || right(at) === right(met) ? right(room) : right(at);
    place = hull(at, { ...room, x, width: end - x, height: holds(at, met) ? room.height : 0 });
  }
}

/** The frames with some of the nodes in them, neither all of `nodes` nor only them */
const sharing = <F extends Rect>(
  nodes: ReadonlySet<string>,
  frames: readonly { frame: F; own: ReadonlySet<string> }[]
): F[] =>
  frames.flatMap(({ frame, own }) =>
    [...own].some(id => nodes.has(id)) && !isSubset(own, nodes) && !isSubset(nodes, own)
      ? frame
      : []
  );

/**
 * The frames that grow for one put at `place` around `nodes`, at their new places: those of `others`
 * that hold all its nodes and whose title or edge it would cover, and so on outwards
 */
export function grownFrames(
  place: Rect,
  nodes: Iterable<string>,
  rects: NodeRects,
  others: readonly SheetFrame[]
): FramePlace[] {
  const chosen = new Set(nodes);
  if (!chosen.size) return [];
  const put: { place: Rect; own: ReadonlySet<string> }[] = [{ place, own: chosen }];
  const grown: FramePlace[] = [];
  for (const { frame, own } of outwards(others, rects)) {
    // One that lies in the new place is an inner frame, though it holds the same nodes
    if (!isSubset(chosen, own) || leavesFree(place, frame)) continue;
    const covering = put.filter(p => isSubset(p.own, own) && !leavesFree(frame, p.place));
    const room = around(covering.map(p => p.place));
    if (!room) continue;
    const x = Math.min(frame.x, room.x);
    const y = Math.min(frame.y, room.y);
    const next = {
      x,
      y,
      width: Math.max(frame.x + frame.width, room.x + room.width) - x,
      height: Math.max(frame.y + frame.height, room.y + room.height) - y,
    };
    put.push({ place: next, own });
    grown.push({ id: frame.id, ...next });
  }
  return grown;
}

/** Where a frame goes, and the frames around it that grow for it */
export interface FrameRoom {
  place: Rect;
  others: FramePlace[];
}

/** A new frame around nodes and the frames that go with them; null without nodes */
export function frameAround(
  nodes: Iterable<string>,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): FrameRoom | null {
  const chosen = new Set([...nodes].filter(id => rects.has(id)));
  const own = [...chosen].flatMap(id => rects.get(id) ?? []);
  const close = around([...own, ...(own.length ? framesOfNodes(frames, rects, chosen) : [])]);
  if (!close) return null;
  const place = clearOf(close, sharing(chosen, outwards(frames, rects)));
  return { place, others: grownFrames(place, chosen, rects, frames) };
}

/** *Fit to its nodes*: the frame around what is in it; null when no node is */
export function fittedFrame(
  frame: SheetFrame,
  rects: NodeRects,
  frames: readonly SheetFrame[]
): FrameRoom | null {
  const nodes = nodesInFrame(frame, rects);
  const own = nodes.flatMap(id => rects.get(id) ?? []);
  const close = around([...own, ...(own.length ? framesInFrame(frame, frames) : [])]);
  if (!close) return null;
  const others = frames.filter(f => f.id !== frame.id);
  const place = clearOf(close, sharing(new Set(nodes), outwards(others, rects)));
  return { place, others: grownFrames(place, nodes, rects, others) };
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
  const stayed = (id: string) => {
    const [was, now] = [before.get(id), after.get(id)];
    return was?.x === now?.x && was?.y === now?.y;
  };
  const inner: { id: string; own: ReadonlySet<string> }[] = [];
  for (const { frame, own } of outwards(frames, before)) {
    const nodes = [...own].flatMap(id => after.get(id) ?? []);
    if (!nodes.length) continue;
    if (![...own].every(stayed)) {
      const within = inner.filter(f => isSubset(f.own, own)).flatMap(f => placed.get(f.id) ?? []);
      const place = around([...nodes, ...within]);
      const near = inner.flatMap(f => ({ frame: placed.get(f.id) ?? frame, own: f.own }));
      if (place) placed.set(frame.id, { ...frame, ...clearOf(place, sharing(own, near)) });
    }
    inner.push({ id: frame.id, own });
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
  look: { title?: string; colour?: string } = {},
  others: readonly FramePlace[] = []
): { frames: SheetFrame[]; frame: SheetFrame } | null {
  if (frames.length >= FRAMES_MAX) return null;
  const title = cleanFrameTitle(look.title ?? '');
  const frame: SheetFrame = {
    id: nextFrameId(frames),
    ...(title ? { title } : {}),
    colour: look.colour ?? nextFrameColour(frames),
    ...rounded(rect),
  };
  return { frames: [...withFramesMoved(frames, others), frame], frame };
}

export interface FrameChange {
  /** An empty one takes the title away */
  title?: string;
  colour?: string;
  place?: Rect;
  /** Other frames that get another place with it */
  others?: readonly FramePlace[];
}

/** The list with one frame changed; the same list when it already is so, or has no such frame */
export function withFrameChanged(
  list: readonly SheetFrame[],
  id: string,
  { title, colour, place, others = [] }: FrameChange
): readonly SheetFrame[] {
  const frames = withFramesMoved(list, others);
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
  /** Without them it keeps its size */
  width?: number;
  height?: number;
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
    if (!to) return f;
    const { x, y, width = f.width, height = f.height } = to;
    if (x === f.x && y === f.y && width === f.width && height === f.height) return f;
    moved = true;
    return { ...f, x, y, width, height };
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
