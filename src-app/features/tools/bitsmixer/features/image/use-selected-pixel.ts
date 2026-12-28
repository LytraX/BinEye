/**
 * The pixel selected in an Image view of an `image` value: its bytes marked in the Hex views of the
 * same value (stores/highlight.ts), and selected by a byte clicked in one. It stays while the value
 * changes, as long as the picture has it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point } from '@shared/domain/geometry';
import { hasPixel, pixelAt, pixelRange } from '@shared/tools/bitsmixer/image-pixel';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { onEmptyCanvas } from '@features/node-canvas/canvas/empty-canvas';
import { edgeTo } from '@shared/tools/bitsmixer/projection/lookup';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import {
  outputValue,
  useHighlight,
  useMarksGoWith,
  type HighlightRange,
} from '@/bitsmixer/stores/highlight';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import type { Source } from './pixel-reader';

/** The op whose picture has the bytes it was given, at the same offsets */
const MAKE_IMAGE = 'image.raw.make';

/** The outputs whose bytes an image's offsets are in: its own, and what Make image made it of */
function valuesOf(sheet: SheetState, { node, port }: Source): string {
  const values = [outputValue(node, port)];
  const made = sheet.nodes.find(n => n.id === node);
  const wire =
    made?.kind === 'op' && made.op === MAKE_IMAGE
      ? edgeTo(sheet.edges, { node, port: 'in' })
      : undefined;
  const from = wire && wireSource(sheet, wire);
  if (from) values.push(outputValue(from.node, from.port));
  return values.join('|');
}

interface SelectedPixel {
  selected: Point | null;
  select: (pixel: Point | null) => void;
}

/**
 * @param view the Image view's node
 * @param source what gives the value; null: no pixel can be selected
 * @param info the picture shown; null while there is none
 * @param onPicked a byte was clicked in a Hex view: this is its pixel
 */
export function useSelectedPixel(
  view: string,
  source: Source | null,
  info: ImageInfo | null,
  onPicked: (pixel: Point) => void
): SelectedPixel {
  const values = useSheetStore(s => (source ? valuesOf(s, source) : ''));
  const place = source ? outputValue(source.node, source.port) : '';
  const [held, setHeld] = useState<{ place: string; pixel: Point } | null>(null);
  if (held && (held.place !== place || (info && !hasPixel(info, held.pixel)))) setHeld(null);
  const selected = info && held?.place === place && hasPixel(info, held.pixel) ? held.pixel : null;
  const select = useCallback(
    (pixel: Point | null) => setHeld(pixel && place ? { place, pixel } : null),
    [place]
  );

  const { offset, length } = info && selected ? pixelRange(info, selected) : NONE;
  useEffect(() => {
    if (!length || !values) return;
    const range: HighlightRange = { values: values.split('|'), offset, length, tree: view };
    useHighlight.getState().setRange(range);
    return () => {
      // Only its own: another view may have marked something since
      const h = useHighlight.getState();
      if (h.range === range) h.setRange(null);
    };
    // The same pixel selected again takes the mark back from another view
  }, [selected, offset, length, values, view]);
  useMarksGoWith(view);

  const pick = useHighlight(s => s.pick);
  const seen = useRef(pick);
  useEffect(() => {
    if (pick === seen.current) return;
    seen.current = pick;
    if (!pick?.port || !info) return;
    if (!values.split('|').includes(outputValue(pick.value, pick.port))) return;
    const pixel = pixelAt(info, pick.offset);
    if (!pixel) return;
    // Of several in one byte, the one that is selected stays
    const holds = offset <= pick.offset && pick.offset < offset + length;
    const shown = holds && selected ? selected : pixel;
    select(shown);
    onPicked(shown);
    // A new pick only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick]);

  const marked = selected !== null;
  useEffect(() => {
    if (!marked) return;
    const end = () => setHeld(null);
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
  }, [marked]);

  return { selected, select };
}

const NONE = { offset: 0, length: 0 };
