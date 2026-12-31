import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { HintOverlay } from '@ui/controls/hint-tooltip';
import { drawRoundedRect } from '@utils/graphics/canvas';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { BitIntResolution } from '@shared/domain/blocks';
import { themeCssColor } from '@shared/theme/theme';
import { drawnColor, themeMode, useDrawnColors } from '@ui/theme-mode';
import { cellEdges, estimatedTileCount, gridTiles, gridTotalWidth } from './bit-grid-tiles';
import { observeGridSize } from './grid-size-observer';
import styles from './bits.module.scss';

/** A part of a label's text: a muted one is drawn fainter (the `≈` of a rounded value) */
export interface BitsLabelPart {
  text: string;
  muted?: boolean;
}

/** A label's text: a string, or parts drawn one after the other */
export type BitsLabelText = string | readonly BitsLabelPart[];

export interface BitsLabel {
  from: number; // starting bit index (0 = least significant)
  bits: number; // number of bits in label
  label: string; // text label
  /** Longer texts, longest first: the first that fits the label is drawn, else `label` */
  texts?: readonly BitsLabelText[];
  /** The hover text over the label, made when it shows */
  hint?: () => string;
  bgcolor: string; // background color (a theme's, or a plain CSS color)
  fgcolor: string; // foreground color, as the background's
}

/** The space a label's text keeps from its edges (CSS px, both sides together) */
const LABEL_TEXT_PADDING = 6;

/** A muted part's opacity, relative to the label's text */
const MUTED_LABEL_ALPHA = 0.6;

/** A label text as one string */
function plainLabelText(text: BitsLabelText): string {
  return typeof text === 'string' ? text : text.map(part => part.text).join('');
}

/** The text a label draws in `width`: the first of its `texts` that fits, else its `label` */
function fittingLabelText(ctx: DrawingContext, lbl: BitsLabel, width: number): BitsLabelText {
  for (const text of lbl.texts ?? []) {
    if (ctx.measureText(plainLabelText(text)).width <= width - LABEL_TEXT_PADDING) {
      return text;
    }
  }

  return lbl.label;
}

/** Draws a label text centred on `x` (the context's font, colour and alpha; middle baseline) */
function drawLabelText(ctx: DrawingContext, text: BitsLabelText, x: number, y: number): void {
  if (typeof text === 'string') {
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
    return;
  }

  // The parts one after the other, from the left edge of the whole text
  const alpha = ctx.globalAlpha;
  let left = x - ctx.measureText(plainLabelText(text)).width / 2;
  ctx.textAlign = 'left';

  for (const part of text) {
    ctx.globalAlpha = part.muted ? alpha * MUTED_LABEL_ALPHA : alpha;
    ctx.fillText(part.text, left, y);
    left += ctx.measureText(part.text).width;
  }

  ctx.globalAlpha = alpha;
}

/** The label under `x` (CSS px of the grid), if any */
function labelAt(
  labels: readonly BitsLabel[],
  bits: number,
  xPositions: number[],
  x: number
): BitsLabel | undefined {
  return labels.find(lbl => {
    const x0 = xPositions[bits - (lbl.from + lbl.bits)];
    const x1 = xPositions[bits - lbl.from];
    return x0 !== undefined && x1 !== undefined && x >= x0 && x < x1;
  });
}

export interface BitsColors {
  selectedColor: string;
  borderColor: string;
  fontColor: string;
  /** The number on a set bit */
  setTextColor: string;
}

const COLORS: BitsColors = {
  selectedColor: themeCssColor('app.bits.set'),
  borderColor: themeCssColor('tools.words.line'),
  fontColor: themeCssColor('app.bits.text'),
  setTextColor: themeCssColor('app.bits.setText'),
};

/** How much of it a grid without the focus shows: on a light ground a text fades sooner than on a dark one */
const QUIET = {
  dark: { cell: 0.7, number: 0.7, band: 0.4, bandText: 0.4 },
  light: { cell: 0.7, number: 0.9, band: 0.6, bandText: 0.85 },
};

/**
 * Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. With `part`
 * (an x range in CSS px), only the cells and labels that reach into it are drawn: a tile of the
 * grid, whose canvas clips the rest.
 */
export function drawBits(
  ctx: DrawingContext,
  bits: BitIntResolution,
  intValue: bigint,
  xPositions: number[],
  cellHeight: number,
  baseLabelsHeight: number,
  colors: BitsColors,
  focused: boolean,
  labels?: BitsLabel[],
  part?: { from: number; to: number }
): void {
  const { selectedColor, borderColor, fontColor, setTextColor } = colors;

  const baseFontSize = 9;
  const fontFamily = 'system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const quiet = QUIET[themeMode()];

  for (let i = 0; i < bits; i++) {
    const bitIndex = bits - i - 1;
    const x0 = xPositions[i];
    const x1 = xPositions[i + 1];

    // A cell's left border reaches half a px left of x0, into the tile before
    if (part && (x1 <= part.from || x0 > part.to)) {
      continue;
    }

    const width = x1 - x0;
    const x = x0;
    const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;

    // Cell with rounded corners
    ctx.save();
    drawRoundedRect(ctx, x + 0, baseLabelsHeight + 0.5, width - 1, cellHeight - 1, 3);

    ctx.globalAlpha = focused ? 1 : quiet.cell;

    if (isSet) {
      ctx.fillStyle = selectedColor;
      ctx.fill();
    }

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Label
    const labelNum = bitIndex + 1;

    ctx.save();
    ctx.globalAlpha = focused ? 1 : quiet.number;
    ctx.fillStyle = isSet ? setTextColor : fontColor;
    ctx.font = `${isSet ? 'bold ' : ''}${baseFontSize}px ${fontFamily}`;
    const rotate = labelNum >= 100;

    if (rotate) {
      const prevBaseline: CanvasTextBaseline = ctx.textBaseline;
      ctx.textBaseline = 'middle';
      ctx.translate(x + width / 2, cellHeight / 2 + baseLabelsHeight);
      ctx.rotate((-78 * Math.PI) / 180);
      ctx.fillText(String(labelNum), 0, 0);
      ctx.textBaseline = prevBaseline;
    } else {
      const m = ctx.measureText(String(labelNum));
      const ascent = m.actualBoundingBoxAscent || baseFontSize * 0.8;
      const descent = m.actualBoundingBoxDescent || baseFontSize * 0.2;
      const textHeight = ascent + descent;
      const baselineY = (cellHeight - textHeight) / 2 + ascent + baseLabelsHeight;
      ctx.fillText(String(labelNum), x + width / 2 - 1, baselineY + 0.5);
    }

    ctx.restore();
  }

  // Custom labels
  if (!labels || labels.length === 0) {
    return;
  }

  for (const lbl of labels) {
    if (lbl.from < 0 || lbl.from >= bits || lbl.bits <= 0 || lbl.from + lbl.bits > bits) {
      continue;
    }
    const x0 = xPositions[bits - (lbl.from + lbl.bits)];
    const x1 = xPositions[bits - lbl.from];

    if (part && (x1 <= part.from || x0 > part.to)) {
      continue;
    }

    const width = x1 - x0;
    const x = x0;

    // Background
    ctx.save();
    ctx.globalAlpha = focused ? 0.8 : quiet.band;
    ctx.fillStyle = drawnColor(lbl.bgcolor);
    drawRoundedRect(ctx, x + 0, 1, width - 1, baseLabelsHeight - 2, 3);
    ctx.fill();

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Text
    ctx.save();
    ctx.globalAlpha = focused ? 0.8 : quiet.bandText;
    ctx.fillStyle = drawnColor(lbl.fgcolor);
    ctx.textBaseline = 'middle';
    drawLabelText(
      ctx,
      fittingLabelText(ctx, lbl, width),
      x + width / 2,
      (baseLabelsHeight + 1) / 2
    );
    ctx.restore();
  }
}

// --- React Component ---

interface BitsProps {
  bits: BitIntResolution;
  intValue: bigint;
  focused: boolean;
  /** The block's minimum width (CSS px): the canvases the grid mounts with are counted from it */
  minWidth: number;
  labels?: BitsLabel[];
  onBitPress?: (bitIndex: number) => void;
}

function BitsComponent({ bits, intValue, focused, minWidth, labels, onBitPress }: BitsProps) {
  // The grid's canvases, left to right: several when it is wider than one canvas renders sharp
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const tilesRef = useRef<HTMLSpanElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const xPositionsRef = useRef<number[] | null>(null);
  // The container's border-box width, from the shared ResizeObserver (null until laid out)
  const boxWidthRef = useRef<number | null>(null);
  const canvasScale = useCanvasScale();
  const colors = useDrawnColors(COLORS);
  const [tileCount, setTileCount] = useState(() => estimatedTileCount(minWidth, bits, canvasScale));

  const BaseCellHeight = bits >= 100 ? 24 : 16;
  const BaseLabelsHeight = labels && labels.length > 0 ? 17 : 0;

  const redraw = useCallback(() => {
    const container = containerRef.current;
    const boxWidth = boxWidthRef.current;

    // Not laid out yet: the first size from the observer draws
    if (!container || !boxWidth) {
      return;
    }

    const cellHeight = BaseCellHeight;
    const xPositions = cellEdges(gridTotalWidth(boxWidth), bits);
    xPositionsRef.current = xPositions;

    const tiles = gridTiles(xPositions, canvasScale);

    if (tiles.length !== tileCount) {
      // Render that many canvases first; the layout effect then draws them
      setTileCount(tiles.length);
      return;
    }

    const height = cellHeight + BaseLabelsHeight;

    tiles.forEach(({ from, to }, t) => {
      const canvas = canvasRefs.current[t];
      const left = xPositions[from];
      const right = xPositions[to];
      // CPU-backed: an accelerated canvas is a composited layer of its own (~100 at 1024 bits)
      const ctx =
        canvas &&
        prepareCanvas(canvas, right - left, height, canvasScale, { willReadFrequently: true });

      if (!ctx) {
        return;
      }

      ctx.translate(-left, 0);
      drawBits(
        ctx,
        bits,
        intValue,
        xPositions,
        cellHeight,
        BaseLabelsHeight,
        colors,
        focused,
        labels,
        tiles.length > 1 ? { from: left, to: right } : undefined
      );
    });

    // One vector drawing of the whole grid, on the first canvas (the others skip the export)
    const first = canvasRefs.current[0];

    if (first) {
      registerCanvasExport(
        first,
        svg =>
          drawBits(
            svg,
            bits,
            intValue,
            xPositions,
            cellHeight,
            BaseLabelsHeight,
            colors,
            focused,
            labels
          ),
        { box: tiles.length > 1 ? (tilesRef.current ?? undefined) : undefined }
      );
    }
  }, [
    bits,
    BaseCellHeight,
    BaseLabelsHeight,
    focused,
    colors,
    labels,
    intValue,
    canvasScale,
    tileCount,
  ]);

  // The observer's callback draws with the current props
  const redrawRef = useRef(redraw);

  // Before paint: a change of value, focus, scale or tiles draws in the same frame. On mount the
  // size isn't known yet and this draws nothing; the observer's first callback does.
  useLayoutEffect(() => {
    redrawRef.current = redraw;
    redraw();
  }, [redraw]);

  useLayoutEffect(() => {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    return observeGridSize(container, width => {
      boxWidthRef.current = width;
      redrawRef.current();
    });
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLSpanElement>) => {
      e.stopPropagation();
      e.preventDefault();

      // The tiles' box: x in the whole grid's CSS px, whichever tile was hit
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const xs = xPositionsRef.current;
      let i = -1;

      if (xs) {
        let lo = 0;
        let hi = xs.length - 2;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;

          if (x < xs[mid]) {
            hi = mid - 1;
          } else if (x >= xs[mid + 1]) {
            lo = mid + 1;
          } else {
            i = mid;
            break;
          }
        }

        if (lo > hi) {
          i = Math.min(Math.max(Math.floor((x / rect.width) * bits), 0), bits - 1);
        }
      } else {
        i = Math.min(Math.max(Math.floor((x / rect.width) * bits), 0), bits - 1);
      }

      if (i < 0 || i >= bits) {
        return;
      }

      const bitIndex = bits - i - 1;
      onBitPress?.(bitIndex);
    },
    [bits, onBitPress]
  );

  const hasHints = Boolean(labels?.some(l => l.hint));

  return (
    <div
      ref={containerRef}
      style={{ '--base-height': `${BaseCellHeight + BaseLabelsHeight}px` } as React.CSSProperties}
      className={cc([styles.container, { [styles.vertical]: bits >= 100 }])}
    >
      <span
        ref={tilesRef}
        className={styles.tiles}
        style={hasHints ? { position: 'relative' } : undefined}
        onPointerDown={handlePointerDown}
        aria-label={`Bit field (${bits} bits)`}
        role="application"
      >
        {Array.from({ length: tileCount }, (_, t) => (
          <canvas
            key={t}
            ref={canvas => {
              canvasRefs.current[t] = canvas;
            }}
            data-export={t > 0 ? 'skip' : undefined}
          />
        ))}
        {hasHints && labels && (
          <StripHint
            labels={labels}
            bits={bits}
            stripHeight={BaseLabelsHeight}
            xPositions={xPositionsRef}
          />
        )}
      </span>
    </div>
  );
}

interface StripHintProps {
  labels: readonly BitsLabel[];
  bits: number;
  stripHeight: number;
  /** The grid's cell edges (CSS px), as last drawn */
  xPositions: React.RefObject<number[] | null>;
}

/**
 * The label strip's hover text: the hovered label's, over that label (the strip is drawn, so the
 * tooltip's anchor is laid over the label's place). It listens to the grid it is rendered in;
 * a grid without a strip renders none.
 */
function StripHint({ labels, bits, stripHeight, xPositions }: StripHintProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const marker = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const element = marker.current?.parentElement;

    if (!element) {
      return;
    }

    const move = (e: PointerEvent) => {
      const xs = xPositions.current;
      const rect = element.getBoundingClientRect();
      const inStrip = e.clientY - rect.top < stripHeight;
      const lbl = xs && inStrip ? labelAt(labels, bits, xs, e.clientX - rect.left) : undefined;
      const i = lbl?.hint ? labels.indexOf(lbl) : null;

      setHovered(prev => (prev === i ? prev : i));
    };
    const leave = () => setHovered(null);

    element.addEventListener('pointermove', move);
    element.addEventListener('pointerleave', leave);

    return () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerleave', leave);
    };
  }, [labels, bits, stripHeight, xPositions]);

  const lbl = hovered !== null ? labels[hovered] : undefined;
  const xs = xPositions.current;
  const left = lbl && xs ? xs[bits - (lbl.from + lbl.bits)] : undefined;
  const right = lbl && xs ? xs[bits - lbl.from] : undefined;

  return (
    <>
      <span ref={marker} hidden />
      {lbl?.hint && left !== undefined && right !== undefined && (
        <HintOverlay
          kind="state"
          text={lbl.hint()}
          style={{ left, width: right - left, right: 'auto', height: stripHeight }}
        />
      )}
    </>
  );
}

export const Bits = memo(BitsComponent);
