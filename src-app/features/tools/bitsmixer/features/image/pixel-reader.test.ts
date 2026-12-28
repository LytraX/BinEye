/** The bytes read for the pixels an Image view says: one read at a time, the one wanted last next */
import { PixelReader } from './pixel-reader';

interface Asked {
  what: string;
  answer: () => void;
  fail: (error: unknown) => void;
  cancel: jest.Mock;
}

/** The rows: each byte the low 8 bits of its number and of its block's */
const value = Uint8Array.from({ length: 4096 * 200 }, (_, at) => at + (at >> 12));
let asked: Asked[];

const client = {
  request: (node: string, port: string, offset: number, length: number) => {
    let answer: () => void = () => undefined;
    let fail: Asked['fail'] = () => undefined;
    const result = new Promise((resolve, reject) => {
      answer = () => resolve({ bytes: value.slice(offset, offset + length) });
      fail = reject;
    });
    const cancel = jest.fn();
    asked.push({ what: `${node}.${port} ${offset}+${length}`, answer, fail, cancel });
    return { result, cancel };
  },
} as unknown as ConstructorParameters<typeof PixelReader>[0];

const reader = (colours = 0) =>
  new PixelReader(
    client,
    { node: 'make', port: 'image' },
    { node: 'rows', port: 'out' },
    { colours, paletteAt: 700 }
  );
const settled = () => new Promise(resolve => setTimeout(resolve));
const view = {};
const pixel = (offset: number, length = 4) => ({ offset, length });

beforeEach(() => {
  asked = [];
});

it('reads one block at a time, then the one wanted last, and none that it has', async () => {
  const read = reader();
  for (const block of [0, 1, 2, 3]) read.want(view, pixel(block * 4096));
  expect(asked.map(a => a.what)).toEqual(['rows.out 0+4096']);
  expect(read.bytes(pixel(0))).toBeNull();
  asked[0].answer();
  await settled();
  expect(asked.map(a => a.what)).toEqual(['rows.out 0+4096', 'rows.out 12288+4096']);
  asked[1].answer();
  await settled();
  expect(read.bytes(pixel(12290))).toEqual(value.slice(12290, 12294));
  read.want(view, pixel(12300));
  expect(asked).toHaveLength(2);
});

it('reads for the view that asked last first', async () => {
  const read = reader();
  read.want({}, pixel(0));
  read.want({}, pixel(4096));
  read.want({}, pixel(8192));
  asked[0].answer();
  await settled();
  expect(asked.map(a => a.what)).toEqual(['rows.out 0+4096', 'rows.out 8192+4096']);
});

it('puts a pixel that lies in two blocks together', async () => {
  const read = reader();
  const across = pixel(4095, 3);
  read.want(view, across);
  asked[0].answer();
  await settled();
  expect(read.bytes(across)).toBeNull();
  asked[1].answer();
  await settled();
  expect(read.bytes(across)).toEqual(value.slice(4095, 4098));
});

it('reads the palette once, from the image itself', async () => {
  const read = reader(3);
  read.want(view, pixel(0, 1));
  asked[0].answer();
  await settled();
  expect(asked[1].what).toBe('make.image 700+12');
  asked[1].answer();
  await settled();
  expect(read.palette).toEqual(value.slice(700, 712));
  read.want(view, pixel(1, 1));
  expect(asked).toHaveLength(2);
});

it('takes nothing of the next picture while it still shows this one', async () => {
  const read = reader();
  const changed = jest.fn();
  read.subscribe(changed);
  read.want(view, pixel(0));
  read.pause(true);
  expect(asked[0].cancel).toHaveBeenCalled();
  asked[0].answer();
  await settled();
  read.want(view, pixel(4096));
  expect(asked).toHaveLength(1);
  expect(changed).not.toHaveBeenCalled();
  expect(read.bytes(pixel(0))).toBeNull();
  read.pause(false);
  expect(asked[1].what).toBe('rows.out 4096+4096');
});

it('keeps the last 64 blocks', async () => {
  const read = reader();
  for (let block = 0; block <= 64; block++) {
    read.want(view, pixel(block * 4096));
    asked[block].answer();
    await settled();
  }
  expect(read.bytes(pixel(0))).toBeNull();
  expect(read.bytes(pixel(4096))).not.toBeNull();
});

it('asks once for a block that can’t be read, until the pointer moves', async () => {
  const read = reader();
  read.want(view, pixel(0));
  asked[0].fail(new Error('gone'));
  await settled();
  expect(asked).toHaveLength(1);
  read.want(view, pixel(4));
  expect(asked).toHaveLength(2);
});

it('reads nothing once no view wants it', async () => {
  const read = reader();
  read.want(view, pixel(0));
  read.want(view, pixel(8192));
  read.want(view, null);
  asked[0].answer();
  await settled();
  expect(asked).toHaveLength(1);
});
