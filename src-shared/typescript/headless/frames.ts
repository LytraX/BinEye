/** A sheet's frames as a description of the document gives them */
import { nodesInFrame } from '../domain/frames';
import type { Rect } from '../domain/placement';
import type { SheetFrame } from '../format/common/frames';
import type { GraphFrame } from './document';

type Box = { [Side in keyof Rect]?: number } & { id: string };

/** `nodes`: with the sizes they'll be drawn at */
export function framesOf(
  frames: readonly SheetFrame[] | undefined,
  nodes: readonly Box[]
): { frames?: GraphFrame[] } {
  if (!frames?.length) return {};
  const rects = new Map(
    nodes.map(({ id, x = 0, y = 0, width = 0, height = 0 }) => [id, { x, y, width, height }])
  );
  return {
    frames: frames.map(({ id, title, colour, x, y, width, height }) => ({
      ...{ id, ...(title ? { title } : {}), colour, x, y, width, height },
      nodes: nodesInFrame({ x, y, width, height }, rects),
    })),
  };
}
