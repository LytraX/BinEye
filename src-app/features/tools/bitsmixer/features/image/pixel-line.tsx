/**
 * What the Image view's bar says of a pixel of an `image` value: `12, 40 · R 200 G 100 B 50 A 255 ·
 * 0x13EC30`, its place, the numbers it stores and the offset of its bytes in a Hex view of the value.
 * The pixel under the pointer, else the selected one.
 *
 * It lies over the bar, so nothing in the bar moves while the pointer does: after the picture's
 * words where there is room, else in their place, and while the pointer is on the picture over the
 * tools as well. Its numbers have a fixed width.
 *
 * Where not all of it fits, whole parts give way, never a part of a number: the offset while the
 * pointer is on the picture, else the numbers, whose bytes the Hex views mark. What fits is worked
 * out with the widest line of the picture, so it stays the same from pixel to pixel.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Point } from '@shared/domain/geometry';
import {
  pixelDigits,
  pixelNumbers,
  pixelRange,
  type PixelNumbers,
} from '@shared/tools/bitsmixer/image-pixel';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { CutHint } from '@ui/controls/hint-tooltip';
import { ownerWindowOf } from '@ui/owner-window';
import { useSnapshot } from '@utils/store/shown-value';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import type { PixelReader } from './pixel-reader';

/** The pixel under the pointer, told to the line alone: the picture isn't drawn again */
export class HoveredPixel {
  private pixel: Point | null = null;
  private readonly listeners = new Set<() => void>();
  readonly get = () => this.pixel;
  readonly set = (pixel: Point | null) => {
    if (pixel?.x === this.pixel?.x && pixel?.y === this.pixel?.y) return;
    this.pixel = pixel;
    for (const changed of this.listeners) changed();
  };
  readonly subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };
}

/** A text as wide as the widest that can be in its place; without one, the room for it */
const wide = (text: number | string | undefined, columns: number) =>
  String(text ?? '').padEnd(columns, '\u00a0');

const P = 'tools.bitsmixer.nodes.image.pixel';

type Part = 'place' | 'numbers' | 'offset';
type Parts = readonly Part[];
const PARTS: Parts = ['place', 'numbers', 'offset'];
/** What the line says, the first that fits */
const HOVERED: readonly Parts[] = [PARTS, ['place', 'numbers'], ['place']];
const SELECTED: readonly Parts[] = [PARTS, ['place', 'offset'], ['place']];

const BETWEEN = ' · ';
const lineOf = (texts: Record<Part, string>, parts: Parts) =>
  parts.map(part => texts[part]).join(BETWEEN);

/** A pixel's line in its parts; `numbers` null: they aren't here yet */
function pixelTexts(
  t: TFunction,
  info: ImageInfo,
  { x, y }: Point,
  numbers: PixelNumbers | null
): Record<Part, string> {
  const digits = pixelDigits(info.format);
  const last = { x: info.width - 1, y: info.height - 1 };
  const place = wide(t(`${P}.place`, { x, y }), t(`${P}.place`, last).length);
  const { index, grey, colour } = numbers ?? {};
  const [r, g, b, a] = (colour ?? []).map(value => wide(value, digits));
  const none = wide(undefined, digits);
  const rgb = { r: r ?? none, g: g ?? none, b: b ?? none };
  const parts: string[] = [];
  if (info.format === 'index8') parts.push(t(`${P}.index`, { index: wide(index, digits) }));
  if (info.format.startsWith('grey')) parts.push(wide(grey, digits));
  else if (a !== undefined || info.alpha) parts.push(t(`${P}.rgba`, { ...rgb, a: a ?? none }));
  else parts.push(t(`${P}.rgb`, rgb));
  const { offset } = pixelRange(info, { x, y });
  return {
    place,
    numbers: parts.join(BETWEEN),
    offset: `0x${offset.toString(16).toUpperCase()}`,
  };
}

/** The bar's gap and its padding (monitor-bar.scss), and the least room after the line, in CSS px */
const GAP = 10;
const LEFT = 16;
const RIGHT = 4;
/** The glyphs whose width is measured */
const GAUGE = 40;

interface Room {
  left: number;
  width: number;
  parts: Parts;
}

/** Where the line goes in its bar, and which of its parts it says there */
function roomIn(bar: HTMLElement, widthOf: (parts: Parts) => number, overTools: boolean): Room {
  const words = bar.querySelector<HTMLElement>('[data-bm-image-header]');
  const tools = bar.querySelector<HTMLElement>('[data-monitor-tools]');
  const wordsEnd = words?.offsetWidth ? words.offsetLeft + words.offsetWidth : LEFT;
  const end = tools ? tools.offsetLeft - GAP : bar.clientWidth - RIGHT;
  const after = wordsEnd + GAP;
  const rooms = [
    { left: after, width: end - after },
    { left: LEFT, width: Math.max(0, end - LEFT) },
  ];
  if (overTools) rooms.push({ left: LEFT, width: bar.clientWidth - RIGHT - LEFT });
  const lines = overTools ? HOVERED : SELECTED;
  for (const parts of lines) {
    const need = widthOf(parts);
    const room = rooms.find(({ width }) => need <= width);
    if (room) return { ...room, parts };
  }
  return { ...rooms[rooms.length - 1], parts: lines[lines.length - 1] };
}

/** How long the line stays at a pixel the pointer has passed, while newer numbers are read */
const LAG_MS = 200;
/** The pixels passed that it can stay at: more than there are frames in that time */
const PASSED = 64;

/**
 * The pixel the line says: the one asked for, or, while that one's numbers are read, the last before
 * it whose numbers are here. So the numbers don't go and come at each block the pointer enters, and
 * what is said always belongs together.
 */
function useSaidPixel(
  pixel: Point | null,
  isKnown: (pixel: Point) => boolean,
  reader: PixelReader,
  hovered: boolean
): Point | null {
  // The newest first
  const trail = useRef<{ reader: PixelReader; hovered: boolean; pixels: Point[] }>(undefined);
  const [late, setLate] = useState(false);
  const isOurs = trail.current?.reader === reader && trail.current.hovered === hovered;
  const passed =
    isOurs && pixel && !isKnown(pixel) ? trail.current?.pixels.find(isKnown) : undefined;
  const { x, y } = pixel ?? { x: -1, y: -1 };
  useEffect(() => {
    const last = trail.current;
    const pixels = last?.reader === reader && last.hovered === hovered ? last.pixels : [];
    trail.current = {
      reader,
      hovered,
      pixels: x < 0 ? [] : [{ x, y }, ...pixels.slice(0, PASSED - 1)],
    };
  }, [reader, hovered, x, y]);
  const stays = passed && `${passed.x}, ${passed.y}`;
  useEffect(() => {
    if (!stays) return;
    const timer = setTimeout(() => setLate(true), LAG_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [stays]);
  return passed && !late ? passed : pixel;
}

interface PixelLineProps {
  bar: RefObject<HTMLElement | null>;
  info: ImageInfo;
  reader: PixelReader;
  hovered: HoveredPixel;
  selected: Point | null;
}

export function PixelLine({ bar, info, reader, hovered, selected }: PixelLineProps) {
  const { t } = useTranslation();
  const under = useSnapshot(hovered.subscribe, hovered.get);
  useSnapshot(reader.subscribe, reader.version);
  const pixel = under ?? selected;
  const range = pixel && pixelRange(info, pixel);
  const { offset, length } = range ?? { offset: 0, length: 0 };
  const viewer = useRef({}).current;
  useEffect(() => {
    reader.want(viewer, length ? { offset, length } : null);
  }, [reader, viewer, offset, length]);
  useEffect(() => () => reader.want(viewer, null), [reader, viewer]);

  const numbersOf = (of: Point) => {
    const bytes = reader.bytes(pixelRange(info, of));
    return bytes && (!info.colours || reader.palette)
      ? pixelNumbers(info, of.x, bytes, reader.palette)
      : null;
  };
  const said = useSaidPixel(pixel, of => numbersOf(of) !== null, reader, under !== null);
  const texts = said && pixelTexts(t, info, said, numbersOf(said));
  const place = texts?.place.length ?? 0;
  const values = texts?.numbers.length ?? 0;
  // The one part whose width changes: room for the largest
  const largest = '0x'.length + (info.height * info.rowBytes - 1).toString(16).length;

  const gauge = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const overTools = under !== null;
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || !place) return;
    const fit = () => {
      const column = (gauge.current?.offsetWidth ?? 0) / GAUGE;
      const widths: Record<Part, number> = { place, numbers: values, offset: largest };
      const widthOf = (parts: Parts) => {
        const between = (parts.length - 1) * BETWEEN.length;
        const columns = parts.reduce((sum, part) => sum + widths[part], between);
        // And what offsetWidth rounds away: a line a little too wide would end in "…"
        return Math.ceil(columns * column) + 1;
      };
      const next = roomIn(el, widthOf, overTools);
      setRoom(last =>
        last?.left === next.left && last.width === next.width && last.parts === next.parts
          ? last
          : next
      );
    };
    fit();
    const win = ownerWindowOf(el);
    if (typeof win.ResizeObserver === 'undefined') return;
    const size = new win.ResizeObserver(fit);
    size.observe(el);
    for (const part of el.children) size.observe(part);
    return () => size.disconnect();
  }, [bar, place, values, largest, overTools]);

  if (!texts) return null;
  const parts = room?.parts ?? PARTS;
  return (
    <>
      <span
        ref={gauge}
        className={styles.pixelGauge}
        style={{ width: `${GAUGE}ch` }}
        data-export="skip"
      />
      <div
        className={styles.pixelLine}
        style={room ? { left: room.left, width: room.width } : { visibility: 'hidden' }}
        data-bm-image-pixel={under ? 'hovered' : 'selected'}
        data-export="skip"
      >
        {lineOf(texts, parts)}
        <CutHint note={parts === PARTS ? undefined : lineOf(texts, PARTS)} />
      </div>
    </>
  );
}
