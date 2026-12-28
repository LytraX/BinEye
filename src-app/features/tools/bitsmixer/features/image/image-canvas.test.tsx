import { fireEvent, render } from '@testing-library/react';
import type { ChannelSet } from '@shared/domain/channels';
import { canvasExport } from '@features/node-canvas/export/canvas-export';
import { ImageCanvas, type CanvasPixels } from './image-canvas';
import type { ImageTiles } from './image-tiles';

/** The pictures put on any canvas, in order */
let drawn: unknown[];

beforeEach(() => {
  drawn = [];
  const context = new Proxy(
    {},
    {
      get: (_target, key) =>
        key === 'drawImage' ? (picture: unknown) => void drawn.push(picture) : () => undefined,
      set: () => true,
    }
  );
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  Object.assign(globalThis, { Path2D: jest.fn() });
  window.matchMedia = (() => ({
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as never;
});
afterEach(() => jest.restoreAllMocks());

it('puts a large picture at 1:1 together from its tiles with the channels that are on', () => {
  const show = jest.fn();
  const tiles = {
    subscribe: () => () => undefined,
    version: () => 0,
    tile: (column: number, row: number, set: ChannelSet) => `${column},${row} ${set}`,
    show,
  } as unknown as ImageTiles;
  const view = (channels?: ChannelSet) => (
    <ImageCanvas
      width={500}
      height={200}
      picture={'the smaller one' as never}
      dims={{ width: 4096, height: 4096 }}
      tiles={tiles}
      channels={channels}
      scale={1}
      pan={{ x: 250, y: 100 }}
      onPan={() => undefined}
    />
  );
  const tilesDrawn = () => drawn.splice(0).filter(picture => typeof picture === 'string');
  const { rerender } = render(view('g'));
  expect(tilesDrawn()).toEqual(['0,0 g', '1,0 g']);
  const range = { left: 0, top: 0, right: 2, bottom: 1 };
  expect(show).toHaveBeenLastCalledWith(expect.anything(), range, 'g');
  rerender(view('rgb'));
  expect(tilesDrawn()).toEqual(['0,0 rgb', '1,0 rgb']);
  expect(show).toHaveBeenLastCalledWith(expect.anything(), range, 'rgb');
  rerender(view());
  expect(tilesDrawn()).toEqual(['0,0 rgba', '1,0 rgba']);
});

describe('an image value’s pixels', () => {
  /** The strokes put on the canvas, by what set them up last */
  let strokes: string[];
  const context = () => {
    const set: Record<string, unknown> = {};
    return new Proxy(set, {
      get: (_target, key) =>
        key === 'stroke' || key === 'strokeRect'
          ? (...at: number[]) => void strokes.push(`${String(key)} ${at.join()}`)
          : key in set
            ? set[String(key)]
            : () => undefined,
    });
  };
  const view = (scale: number, more: Partial<CanvasPixels> = {}, width = 200) => (
    <ImageCanvas
      width={width}
      height={200}
      picture={'the picture' as never}
      dims={{ width: 100, height: 100 }}
      scale={scale}
      pan={{ x: 50, y: 50 }}
      onPan={() => undefined}
      pixels={{ selected: null, hover: () => undefined, ...more }}
    />
  );
  const drawn = (element: ReturnType<typeof view>) => {
    strokes = [];
    const { container, unmount } = render(element);
    const onScreen = strokes.splice(0);
    const canvas = container.querySelector('canvas');
    canvasExport(canvas as HTMLCanvasElement)?.draw(context() as never);
    unmount();
    return { onScreen, exported: strokes };
  };
  beforeEach(() => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context() as never);
  });

  it('have a grid from 8×, on the screen only', () => {
    expect(drawn(view(7)).onScreen).toEqual([]);
    // The two tones of its lines
    expect(drawn(view(8))).toEqual({ onScreen: ['stroke ', 'stroke '], exported: [] });
  });

  it('have a frame round the selected one, on the screen only', () => {
    // 50, 50 is 4 px wide from 100, 100 on: the frame is 5 at least, its lines 2 and 1 outside
    const frame = ['strokeRect 98.5,98.5,7,7', 'strokeRect 97,97,10,10'];
    expect(drawn(view(4, { selected: { x: 50, y: 50 } }))).toEqual({
      onScreen: frame,
      exported: [],
    });
  });
});

it.each([0.5, 1, 2])('goes with the pointer that drags it on a sheet at %s', zoom => {
  jest
    .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, width: 200 * zoom, height: 200 * zoom } as DOMRect);
  const onPan = jest.fn();
  const { container } = render(
    <ImageCanvas
      width={200}
      height={200}
      picture={'the picture' as never}
      dims={{ width: 100, height: 100 }}
      scale={4}
      pan={{ x: 50, y: 50 }}
      onPan={onPan}
    />
  );
  fireEvent.mouseDown(container.children[0], { button: 0, clientX: 100, clientY: 100 });
  // 10 and 5 pixels of the picture
  fireEvent.mouseMove(window, { clientX: 100 + 40 * zoom, clientY: 100 - 20 * zoom });
  fireEvent.mouseUp(window);
  expect(onPan).toHaveBeenLastCalledWith({ x: 40, y: 55 });
});
