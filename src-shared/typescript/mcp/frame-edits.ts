/**
 * `edit_document`'s edits of a sheet's frames, the same for both tools' sheets: made by what the
 * canvas makes them with (domain/frames.ts). None of them moves a node.
 */
import { COLOUR_NAMES } from '../format/common/colour-names';
import {
  FRAME_MIN_HEIGHT,
  FRAME_MIN_WIDTH,
  FRAME_TITLE_MAX,
  FRAMES_MAX,
  isFrameTitleLong,
  type SheetFrame,
} from '../format/common/frames';
import {
  frameAround,
  framesOver,
  grownFrames,
  nodesInFrame,
  withFrame,
  withFrameChanged,
  withoutFrame,
  type FrameOver,
  type NodeRects,
} from '../domain/frames';
import type { Rect } from '../domain/placement';
import type { PlacedNode } from '../domain/wire-paths';
import { sameName } from '../utils/names';
import { fail, number, text } from './edit-values';
import type { Found } from './placing';

const LOOK = ['title', 'colour'];
const PLACE = ['x', 'y', 'width', 'height'] as const;

/** Each edit and the fields it takes besides `do` */
export const FRAME_FIELDS = {
  add_frame: ['sheet', 'nodes', ...PLACE, ...LOOK, 'as'],
  set_frame: ['frame', 'sheet', 'nodes', ...PLACE, ...LOOK],
  remove_frame: ['frame', 'sheet'],
} as const;

/** Where each frame added is, by what the reply calls it */
export type FramesAdded = Record<string, { id: string } & Rect>;

/** The document whose frames are edited, in its tool's words */
export interface FramedDocument {
  /** Each sheet that has a canvas */
  sheets: () => readonly { id: string; name: string }[];
  sheetCalled: (given: unknown) => string;
  nodeCalled: (given: unknown, sheet: string | undefined) => Found;
  nodes: (sheet: string) => readonly PlacedNode[];
  frames: (sheet: string) => readonly SheetFrame[];
  setFrames: (sheet: string, frames: readonly SheetFrame[]) => void;
}

const given = (value: unknown) => value !== undefined && value !== null;

/** A frame over nodes, as a reply names them */
export const overOn = (sheet: string, { frame, nodes }: FrameOver): FrameOver => ({
  frame: `${sheet}/${frame}`,
  nodes: nodes.map(id => `${sheet}/${id}`),
});

/** What an edit says of a frame's title and colour */
function lookGiven(edit: Record<string, unknown>): { title?: string; colour?: string } {
  const title = given(edit.title) ? text(edit.title, 'title') : undefined;
  if (title !== undefined && isFrameTitleLong(title))
    fail('mcp.edits.frames.title', { most: FRAME_TITLE_MAX });
  const colour = given(edit.colour) ? text(edit.colour, 'colour') : undefined;
  const colours: readonly string[] = COLOUR_NAMES;
  if (colour !== undefined && !colours.includes(colour))
    fail('mcp.edits.side', { field: 'colour', sides: colours.join(', ') });
  return {
    ...(title === undefined ? {} : { title }),
    ...(colour === undefined ? {} : { colour }),
  };
}

/** The place an edit gives, or a part of it */
function placeOf(edit: Record<string, unknown>): Partial<Rect> {
  const place: Partial<Rect> = {};
  for (const field of PLACE) if (given(edit[field])) place[field] = number(edit[field], field);
  const least = { width: FRAME_MIN_WIDTH, height: FRAME_MIN_HEIGHT };
  for (const side of ['width', 'height'] as const)
    if ((place[side] ?? least[side]) < least[side])
      fail('mcp.edits.frames.small', { side, least: least[side] });
  return place;
}

const whole = ({ x, y, width, height }: Partial<Rect>): Rect | null =>
  x === undefined || y === undefined || width === undefined || height === undefined
    ? null
    : { x, y, width, height };

/** The frame edits of one call */
export class FrameEdits {
  readonly added: FramesAdded = {};
  private readonly temp = new Map<string, Found>();
  /** The frames that go around nodes, once each node of the call has its place */
  private readonly around = new Map<string, Found & { nodes: string[] }>();
  /** The frames added at a place, for the ones around them to grow */
  private readonly put = new Map<string, Found>();

  constructor(private readonly doc: FramedDocument) {}

  /** `as`: what the reply calls the frame */
  add(edit: Record<string, unknown>, as: string): void {
    const { doc } = this;
    const [look, place] = [lookGiven(edit), placeOf(edit)];
    const around = this.nodesGiven(edit, place);
    const sheet = around?.sheet ?? doc.sheetCalled(edit.sheet);
    const at = around ? this.roughly(around) : whole(place);
    if (!at) return fail('mcp.edits.frames.place');
    const made = withFrame(doc.frames(sheet), at, look);
    if (!made) return fail('mcp.edits.frames.full', { most: FRAMES_MAX });
    doc.setFrames(sheet, made.frames);
    const found = { sheet, id: made.frame.id };
    this.temp.set(as, found);
    this.added[as] = { id: `${sheet}/${found.id}`, ...at };
    if (around) this.around.set(this.added[as].id, { ...found, nodes: around.nodes });
    else this.put.set(this.added[as].id, found);
  }

  set(edit: Record<string, unknown>): void {
    const { doc } = this;
    const { sheet, id } = this.called(edit.frame, edit.sheet);
    const [look, place] = [lookGiven(edit), placeOf(edit)];
    const around = this.nodesGiven({ ...edit, sheet }, place);
    const key = `${sheet}/${id}`;
    const frames = doc.frames(sheet);
    const was = frames.find(f => f.id === id) as SheetFrame;
    if (around) this.around.set(key, { sheet, id, nodes: around.nodes });
    else if (Object.keys(place).length) this.around.delete(key);
    // Without a place given, the frame's own isn't made anew: that would round it
    const moved = Object.keys(place).length ? { place: { ...was, ...place } } : {};
    doc.setFrames(sheet, withFrameChanged(frames, id, { ...look, ...moved }));
  }

  remove(edit: Record<string, unknown>): void {
    const { sheet, id } = this.called(edit.frame, edit.sheet);
    this.doc.setFrames(sheet, withoutFrame(this.doc.frames(sheet), id));
    this.around.delete(`${sheet}/${id}`);
    this.put.delete(`${sheet}/${id}`);
    for (const [as, one] of Object.entries(this.added))
      if (one.id === `${sheet}/${id}`) delete this.added[as];
  }

  /** Where the frames a node isn't put in are, once those that go around nodes are there */
  apart(sheet: string, node: string, rects: NodeRects): Rect[] {
    return this.doc.frames(sheet).flatMap(frame => {
      const around = this.around.get(`${sheet}/${frame.id}`);
      if (!around) return frame;
      return around.nodes.includes(node) ? [] : (frameAround(around.nodes, rects, [])?.place ?? []);
    });
  }

  /** The frames put around nodes that lie over others: SHEET/FRAME, and those nodes' SHEET/NODE */
  over(rects: (sheet: string) => NodeRects): FrameOver[] {
    return [...this.around.values()].flatMap(({ sheet, id, nodes }) =>
      framesOver(
        this.doc.frames(sheet).filter(f => f.id === id),
        rects(sheet),
        () => new Set(nodes)
      ).map(over => overOn(sheet, over))
    );
  }

  /** Puts the frames that go around nodes there, and says where each frame added is */
  settle(rects: (sheet: string) => NodeRects): void {
    const { doc } = this;
    // The smaller ones first: one around more nodes goes around their frames too
    const waiting = [...this.around.values()].sort((a, b) => a.nodes.length - b.nodes.length);
    // The others of a sheet that have their places already
    const placed = (sheet: string, id: string) => {
      const unset = new Set([id, ...waiting.flatMap(w => (w.sheet === sheet ? w.id : []))]);
      return doc.frames(sheet).filter(f => !unset.has(f.id));
    };
    for (const [key, { sheet, id }] of this.put) {
      const frame = doc.frames(sheet).find(f => f.id === id);
      if (!frame || this.around.has(key)) continue;
      const on = rects(sheet);
      const others = grownFrames(frame, nodesInFrame(frame, on), on, placed(sheet, id));
      doc.setFrames(sheet, withFrameChanged(doc.frames(sheet), id, { others }));
    }
    while (waiting.length) {
      const { sheet, id, nodes } = waiting.shift() as (typeof waiting)[number];
      const room = frameAround(nodes, rects(sheet), placed(sheet, id));
      if (room) doc.setFrames(sheet, withFrameChanged(doc.frames(sheet), id, room));
    }
    for (const [as, { id: ref }] of Object.entries(this.added)) {
      const [sheet, id] = ref.split('/');
      const frame = doc.frames(sheet).find(f => f.id === id);
      if (!frame) delete this.added[as];
      else {
        const { x, y, width, height } = frame;
        this.added[as] = { id: ref, x, y, width, height };
      }
    }
  }

  /** The nodes an edit names for its frame to go around, all of one sheet; not beside a place */
  private nodesGiven(edit: Record<string, unknown>, place: Partial<Rect>) {
    const { nodes, sheet: on } = edit;
    if (!given(nodes)) return null;
    if (Object.keys(place).length || !Array.isArray(nodes) || !nodes.length)
      return fail('mcp.edits.frames.place');
    let sheet = given(on) && on !== '' ? this.doc.sheetCalled(on) : undefined;
    const ids: string[] = [];
    for (const one of nodes as unknown[]) {
      const found = this.doc.nodeCalled(one, sheet);
      sheet ??= found.sheet;
      if (found.sheet !== sheet) {
        const name = this.doc.sheets().find(({ id }) => id === sheet)?.name;
        fail('mcp.edits.nodeElsewhere', { node: String(one), sheet: name });
      }
      ids.push(found.id);
    }
    return { sheet: sheet as string, nodes: ids };
  }

  /** Where the nodes are before all have their places: the frame is there until `settle` */
  private roughly({ sheet, nodes }: { sheet: string; nodes: string[] }): Rect | null {
    const on = this.doc.nodes(sheet);
    const points = new Map(on.map(({ id, x, y }) => [id, { x, y, width: 0, height: 0 }]));
    return frameAround(nodes, points, [])?.place ?? null;
  }

  /** A frame by its `as`, SHEET/ID, or in `sheet` (or any) by its id or its title */
  private called(name: unknown, on: unknown): Found {
    if (typeof name !== 'string' || !name) return fail('mcp.edits.frames.needs');
    const temp = this.temp.get(name);
    if (temp && this.doc.frames(temp.sheet).some(f => f.id === temp.id)) return temp;
    const only = given(on) && on !== '' ? this.doc.sheetCalled(on) : undefined;
    const sheets = this.doc.sheets().filter(({ id }) => only === undefined || id === only);
    const among = (wanted: (frame: SheetFrame, prefixes: string[]) => boolean) =>
      sheets.flatMap(({ id: sheet, name: called }) =>
        this.doc
          .frames(sheet)
          .filter(f => wanted(f, [`${sheet}/`, `${called}/`]))
          .map(({ id }) => ({ sheet, id }))
      );
    const isCalled = (frame: SheetFrame, wanted: string) =>
      frame.id === wanted || (!!frame.title && sameName(frame.title, wanted));
    const found = [
      among((f, prefixes) =>
        prefixes.some(p => name.startsWith(p) && isCalled(f, name.slice(p.length)))
      ),
      among(f => f.id === name),
      among(f => isCalled(f, name)),
    ].find(list => list.length);
    if (found?.length === 1) return found[0];
    return fail(found ? 'mcp.edits.frames.two' : 'mcp.edits.frames.none', { given: name });
  }
}
