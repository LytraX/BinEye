/**
 * The pixel selected in an Image view of an `image` value: its bytes marked in the Hex views of the
 * same value (stores/highlight.ts), and selected by a byte clicked in one. It stays while the value
 * changes, as long as the picture has it.
 */
import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { Point } from '@shared/domain/geometry';
import { hasPixel, pixelAt, pixelRange } from '@shared/tools/bitsmixer/image-pixel';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { onEmptyCanvas } from '@features/node-canvas/canvas/empty-canvas';
import { MAKE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { edgeTo } from '@shared/tools/bitsmixer/projection/lookup';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { outputValue, useHighlight, type HighlightRange } from '@/bitsmixer/stores/highlight';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import type { Source } from './pixel-reader';

/** What gives the picture; of a list of images, the item's place in it is `at` */
interface PixelSource extends Source {
  at?: number;
}

/**
 * The outputs whose bytes an image's offsets are in: its own, and what Make image made it of, at the
 * same offsets, but for an item of a list
 */
function valuesOf(sheet: SheetState, { node, port, at }: PixelSource): string {
  const values = [outputValue(node, port)];
  if (at !== undefined) return values[0];
  const made = sheet.nodes.find(n => n.id === node);
  const wire =
    made?.kind === 'op' && made.op === MAKE_IMAGE
      ? edgeTo(sheet.edges, { node, port: 'in' })
      : undefined;
  const from = wire && wireSource(sheet, wire);
  if (from) values.push(outputValue(from.node, from.port));
  return values.join('|');
}

interface Held {
  /** The output whose picture has the pixel */
  place: string;
  pixel: Point;
}
/** By monitor: its node and its sidebar tab have the same pixel, as they have the same zoom */
const useHeld = create<Record<string, Held | undefined>>(() => ({}));
const mountedViews = new Map<string, number>();

/** Counts the views of a monitor; the last one takes its pixel along. Gives whether this one is there */
function useCounted(view: string | null) {
  const there = useRef(false);
  useEffect(() => {
    if (view === null) return;
    there.current = true;
    mountedViews.set(view, (mountedViews.get(view) ?? 0) + 1);
    return () => {
      there.current = false;
      const left = (mountedViews.get(view) ?? 1) - 1;
      if (left > 0) mountedViews.set(view, left);
      else {
        mountedViews.delete(view);
        useHeld.setState({ [view]: undefined });
      }
    };
  }, [view]);
  return useCallback(() => there.current, []);
}

interface SelectedPixel {
  selected: Point | null;
  select: (pixel: Point | null) => void;
}

/**
 * @param view the Image view's node; null for a view that has no selection
 * @param source what gives the value; null: no pixel can be selected
 * @param info the picture shown; null while there is none
 * @param onPicked a byte was clicked in a Hex view: this is its pixel
 */
export function useSelectedPixel(
  view: string | null,
  source: PixelSource | null,
  info: ImageInfo | null,
  onPicked: (pixel: Point) => void
): SelectedPixel {
  const values = useSheetStore(s => (source ? valuesOf(s, source) : ''));
  const place = source ? outputValue(source.node, source.port) : '';
  // First, so that at an unmount it has counted before the mark below looks
  const isThere = useCounted(view);
  const held = useHeld(s => (view === null ? undefined : s[view]));
  const select = useCallback(
    (pixel: Point | null) => {
      if (view !== null)
        useHeld.setState({ [view]: pixel && place ? { place, pixel } : undefined });
    },
    [view, place]
  );
  const gone = !!held && (held.place !== place || (!!info && !hasPixel(info, held.pixel)));
  useEffect(() => {
    if (gone) select(null);
  }, [gone, select]);
  const selected = info && held && !gone ? held.pixel : null;

  const base = source?.at ?? 0;
  const inItem = info && selected ? pixelRange(info, selected) : NONE;
  const offset = base + inItem.offset;
  const { length } = inItem;
  useEffect(() => {
    if (!length || !values || view === null) return;
    const range: HighlightRange = { values: values.split('|'), offset, length, tree: view };
    // Another view of this monitor may have set it, and another monitor may have marked something since
    const own = () => isSame(useHighlight.getState().range, range);
    if (!own()) useHighlight.getState().setRange(range);
    return () => {
      if (own() && (isThere() || !mountedViews.has(view))) useHighlight.getState().setRange(null);
    };
    // The same pixel selected again takes the mark back from another view
  }, [selected, offset, length, values, view, isThere]);

  const pick = useHighlight(s => s.pick);
  const seen = useRef(pick);
  useEffect(() => {
    if (pick === seen.current) return;
    seen.current = pick;
    if (!pick?.port || !info) return;
    if (!values.split('|').includes(outputValue(pick.value, pick.port))) return;
    const pixel = pixelAt(info, pick.offset - base);
    if (!pixel) return;
    // Of several in one byte, the one that is selected stays. As a new object, so that the mark is
    // set again when another view has marked something since
    const holds = offset <= pick.offset && pick.offset < offset + length;
    const shown = holds && selected ? { ...selected } : pixel;
    select(shown);
    onPicked(shown);
    // A new pick only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  const marked = selected !== null;
  useEffect(() => {
    if (!marked) return;
    const end = () => select(null);
    const onPress = (e: PointerEvent) => {
      if (e.button === 0 && onEmptyCanvas(e.target) && !useSheetStore.getState().spacePressed)
        end();
    };
    // eslint-disable-next-line no-restricted-properties -- the sheet is in the main page's
    window.addEventListener('pointerdown', onPress, true);
    // Escape on the sheet clears its selection
    const stop = useSheetStore.subscribe((now, before) => {
      if (before.selected.length && !now.selected.length && now.nodes === before.nodes) end();
    });
    return () => {
      // eslint-disable-next-line no-restricted-properties -- as above
      window.removeEventListener('pointerdown', onPress, true);
      stop();
    };
  }, [marked, select]);

  return { selected, select };
}

const NONE = { offset: 0, length: 0 };

const isSame = (a: HighlightRange | null, b: HighlightRange) =>
  a?.tree === b.tree &&
  a.offset === b.offset &&
  a.length === b.length &&
  a.values.join('|') === b.values.join('|');
