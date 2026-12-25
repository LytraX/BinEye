import { render } from '@testing-library/react';
import type { ChannelSet } from '@shared/domain/channels';
import { ImageCanvas } from './image-canvas';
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
