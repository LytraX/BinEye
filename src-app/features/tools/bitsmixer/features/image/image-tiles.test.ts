/** The tiles an Image view reads of a large picture: the ones it shows, no others, and each once */
import { TILE_BYTES } from '@shared/tools/bitsmixer/image-value';
import { ImageTiles, tilesShown } from './image-tiles';

const image = { width: 256 * 40, height: 256 * 40 };
interface Asked {
  offset: number;
  answer: () => void;
  cancel: jest.Mock;
}

let asked: Asked[];
let closed: number;
const client = {
  request: (_node: string, _port: string | undefined, offset: number) => {
    let answer: () => void = () => undefined;
    const result = new Promise(resolve => {
      answer = () => resolve({ bytes: new Uint8Array(TILE_BYTES) });
    });
    const cancel = jest.fn();
    asked.push({ offset, answer, cancel });
    return { result, cancel };
  },
} as unknown as ConstructorParameters<typeof ImageTiles>[0];

const settled = () => new Promise(resolve => setTimeout(resolve));
const tileOf = ({ offset }: Asked) => offset / TILE_BYTES;

beforeEach(() => {
  asked = [];
  closed = 0;
  Object.assign(globalThis, {
    ImageData: jest.fn(),
    createImageBitmap: () => Promise.resolve({ close: () => void closed++ }),
  });
});

it('finds the tiles a view shows', () => {
  const view = { width: 1000, height: 600 };
  expect(tilesShown(image, view, { x: 0, y: 0 }, 1)).toEqual({
    left: 0,
    top: 0,
    right: 4,
    bottom: 3,
  });
  expect(tilesShown(image, view, { x: -255, y: -256 }, 1)).toEqual({
    left: 0,
    top: 1,
    right: 5,
    bottom: 4,
  });
  expect(tilesShown(image, view, { x: -1024, y: 0 }, 4)).toMatchObject({ left: 1, right: 2 });
  // The last tile, and none past it
  const end = { x: 1000 - image.width, y: 600 - image.height };
  expect(tilesShown(image, view, end, 1)).toMatchObject({ right: 40, bottom: 40 });
});

it('reads what is shown, a few at a time, and each tile once', async () => {
  const tiles = new ImageTiles(client, 'node', image);
  const view = {};
  const drawn = jest.fn();
  tiles.subscribe(drawn);
  tiles.show(view, { left: 0, top: 0, right: 4, bottom: 3 });
  expect(asked).toHaveLength(6);
  // It grows as the tiles come
  for (const tile of asked) {
    tile.answer();
    await settled();
  }
  expect(asked.map(tileOf)).toEqual([0, 1, 2, 3, 40, 41, 42, 43, 80, 81, 82, 83]);
  expect(drawn).toHaveBeenCalledTimes(12);
  expect(tiles.tile(3, 2)).toBeDefined();
  tiles.show(view, { left: 1, top: 0, right: 4, bottom: 3 });
  expect(asked).toHaveLength(12);
  tiles.stop();
  expect(closed).toBe(12);
});

it('lets go what was scrolled away before it came', async () => {
  const tiles = new ImageTiles(client, 'node', image);
  const view = {};
  tiles.show(view, { left: 0, top: 0, right: 2, bottom: 1 });
  tiles.show(view, { left: 10, top: 0, right: 12, bottom: 1 });
  expect(asked.map(a => a.cancel.mock.calls.length)).toEqual([1, 1, 0, 0]);
  asked[0].answer();
  await settled();
  expect(tiles.tile(0, 0)).toBeUndefined();
  // Another view still shows the first two: they stay asked for
  const other = {};
  tiles.show(other, { left: 0, top: 0, right: 1, bottom: 1 });
  tiles.show(view, null);
  expect(asked.at(-1)?.cancel).not.toHaveBeenCalled();
  tiles.stop();
});

it('keeps the tiles shown last', async () => {
  const tiles = new ImageTiles(client, 'node', image);
  const view = {};
  for (let row = 0; row < 40; row += 2) {
    tiles.show(view, { left: 0, top: row, right: 10, bottom: row + 2 });
    for (let i = (row / 2) * 20; i < asked.length; i++) {
      asked[i].answer();
      await settled();
    }
  }
  expect(asked).toHaveLength(400);
  expect(closed).toBeGreaterThanOrEqual(400 - 256);
  expect(tiles.tile(0, 0)).toBeUndefined();
  expect(tiles.tile(9, 39)).toBeDefined();
  tiles.stop();
});
