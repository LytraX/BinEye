/**
 * The views drawn on a canvas register the drawing a sheet's export repeats
 * (`registerCanvasExport`): the same calls as on the screen, without what the pointer shows.
 */
import { fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { i18n } from '@i18n';
import { DiffView, type DiffWords } from '@/bitsmixer/features/diff/diff-view';
import { EntropyChart } from '@/bitsmixer/features/entropy/entropy-chart';
import { hexLayout } from '@/bitsmixer/features/hex/hex-render';
import { HexView } from '@/bitsmixer/features/hex/hex-view';
import type { HexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { ImageCanvas } from '@/bitsmixer/features/image/image-canvas';
import { layoutBlock } from '@/bitsmixer/features/text/text-layout';
import { TextView } from '@/bitsmixer/features/text/text-view';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';
import { canvasExport } from '@features/node-canvas/export/canvas-export';
import type { DrawingContext } from '@utils/graphics/draw-context';

void i18n;

const CW = 7;

/** A 2D context that keeps what it's told: `name=value` for a property, `name(…)` for a call */
function recorder(): { ctx: DrawingContext; calls: string[] } {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_target, name: string) => {
      if (name === 'measureText') return (text: string) => ({ width: text.length * CW });
      return (...values: unknown[]) => {
        calls.push(`${name}(${values.map(String).join(', ')})`);
      };
    },
    set: (_target, name: string, value) => {
      calls.push(`${name}=${String(value)}`);
      return true;
    },
  });
  return { ctx: ctx as unknown as DrawingContext, calls };
}

let screen: string[] = [];

beforeEach(() => {
  window.matchMedia = (() => ({
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as never;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    const { ctx, calls } = recorder();
    screen = calls;
    return ctx;
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

/** The view's canvas and what its registered drawing does */
function exported(view: ReactElement) {
  const { container } = render(view);
  const canvas = container.querySelector('canvas') as HTMLCanvasElement;
  const draw = () => {
    const { ctx, calls } = recorder();
    canvasExport(canvas)?.draw(ctx);
    return calls;
  };
  return { canvas, draw };
}

/** What the screen got after its canvas was cleared */
const drawnLast = (calls: string[]) => screen.slice(-calls.length);
const texts = (calls: string[]) =>
  calls.flatMap(call => /^fillText\((.*), [\d.]+, [\d.]+\)$/.exec(call)?.[1] ?? []);

const BYTES = new TextEncoder().encode('Κλειδί: 钥匙\nkey=00112233\n\u0001\tend');
const nothing = () => undefined;

const windows = {
  shownWindow: (i: number) => (i === 0 ? BYTES : undefined),
  window: (i: number) => (i === 0 ? BYTES : undefined),
  version: 1,
} as unknown as HexWindows;

it('Hex: the rows and the highlight, not the byte under the pointer', () => {
  const { canvas, draw } = exported(
    <HexView
      width={600}
      height={120}
      firstRow={0}
      bytes={BYTES.length}
      windows={windows}
      onFirstRow={nothing}
      highlight={{ start: 2, end: 6 }}
    />
  );
  const calls = draw();
  expect(texts(calls)).toEqual(expect.arrayContaining(['ce', '9a']));
  expect(drawnLast(calls)).toEqual(calls);

  fireEvent.mouseMove(canvas, { clientX: 120, clientY: 30 });
  expect(draw()).toEqual(calls);
});

it('Text: the rows, their numbers and the selection', () => {
  const layout = layoutBlock({
    enc: encodingOrDefault('utf-8'),
    block: 0,
    bytes: BYTES,
    prevTail: null,
    nextHead: null,
    cols: 40,
  });
  const { draw } = exported(
    <TextView
      width={400}
      height={120}
      charWidth={CW}
      gutter={2}
      anchor={{ block: 0, row: 0 }}
      layoutOf={() => layout}
      lastBlock={0}
      extent={BYTES.length}
      index={{ before: () => 0, counted: 1, total: 2, counting: false }}
      selection={{ from: 0, to: 6 }}
      version={1}
      onAnchor={nothing}
      onScroll={nothing}
      onOffset={nothing}
      onSelection={nothing}
      onCopy={nothing}
      onSelectAll={nothing}
    />
  );
  const calls = draw();
  expect(texts(calls).join('')).toContain('Κλειδί:');
  expect(texts(calls)).toEqual(expect.arrayContaining(['钥', '匙']));
  expect(drawnLast(calls)).toEqual(calls);
});

const WORDS: DiffWords = {
  unchanged: n => `${n} unchanged`,
  identical: n => `${n} identical`,
  stopped: (a, b) => `stopped at ${a} and ${b}`,
  longer: 'longer',
  cut: 'cut',
};
const diff = {
  width: 500,
  height: 120,
  charWidth: CW,
  top: 0,
  onTop: nothing,
  left: 0,
  onLeft: nothing,
  words: WORDS,
  onUnfold: nothing,
  version: 1,
};
const cells = (text: string) =>
  [...text].map((c, i) => ({ text: c, key: c, col: i, width: 1, control: false, bad: false }));

it('Diff of lines: the rows, the folds and the marks, cut at the gutter', () => {
  const rows = [
    { kind: 'fold', a: 0, b: 0, lines: 7 },
    { kind: 'del', a: 7, hunk: 0, k: 0, pair: 7 },
    { kind: 'add', b: 7, hunk: 0, k: 0, pair: 7 },
  ] as const;
  const { draw } = exported(
    <DiffView
      {...diff}
      count={rows.length}
      lines={{
        rowAt: i => rows[i],
        digits: 2,
        line: side => ({ cells: cells(side), marks: [[0, 1]], cut: false }),
      }}
    />
  );
  const calls = draw();
  expect(texts(calls)).toEqual(['7 unchanged', '8', '−', 'a', '8', '+', 'b']);
  expect(calls.filter(call => call === 'clip()')).toHaveLength(2);
  expect(drawnLast(calls)).toEqual(calls);
});

it('Diff of bytes: both sides of a row', () => {
  const rows = [
    { kind: 'a', row: 0 },
    { kind: 'b', row: 0 },
  ] as const;
  const { draw } = exported(
    <DiffView
      {...diff}
      width={700}
      count={rows.length}
      bytes={{
        rowAt: i => rows[i],
        layout: hexLayout(8, 8),
        row: side => Uint8Array.of(0x41, side === 'a' ? 0x42 : 0x43),
      }}
    />
  );
  const calls = draw();
  expect(texts(calls)).toEqual(expect.arrayContaining(['A', 'B', '41', '42', '43']));
  expect(drawnLast(calls)).toEqual(calls);
});

it.each(['entropy', 'frequency'] as const)('Entropy (%s): the chart without the pointer', mode => {
  const { canvas, draw } = exported(
    <EntropyChart
      width={300}
      height={120}
      mode={mode}
      values={[1, 7.9, 4]}
      count={3}
      total={3}
      counts={Array.from({ length: 256 }, (_, i) => i)}
      selected={1}
      version={1}
      onHover={nothing}
      onPick={nothing}
      axisEnd="12 KB"
    />
  );
  const calls = draw();
  expect(calls.length).toBeGreaterThan(10);
  expect(drawnLast(calls)).toEqual(calls);

  fireEvent.mouseMove(canvas, { clientX: 100, clientY: 50 });
  expect(screen.length).toBeGreaterThan(calls.length);
  expect(draw()).toEqual(calls);
});

it.each([0.5, 8])('Image at %s×: the picture where it is, over its checkerboard', scale => {
  const picture = document.createElement('canvas');
  const { draw } = exported(
    <ImageCanvas
      width={200}
      height={100}
      picture={picture}
      dims={{ width: 100, height: 80 }}
      scale={scale}
      resetKey="one"
    />
  );
  const calls = draw();
  const image = calls.find(call => call.startsWith('drawImage('));
  expect(image).toContain(`${100 * scale}, ${80 * scale})`);
  expect(calls).toContain(`imageSmoothingEnabled=${scale < 1}`);
  expect(drawnLast(calls)).toEqual(calls);
});
