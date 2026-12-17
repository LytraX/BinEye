import { canWriteImage, imageCopyBlock, svgText, writeImage } from './image-copy';
import { useClipboardRefusal } from '@ui/clipboard';
import type { ImageData } from './use-image-data';
import type { ImageType } from '@shared/tools/bitsmixer/image-model';

class Item {
  constructor(private readonly data: Record<string, Blob | Promise<Blob>>) {}
  get types() {
    return Object.keys(this.data);
  }
  async getType(type: string) {
    return this.data[type];
  }
}

const write = jest.fn<Promise<void>, [Item[]]>();
const drawImage = jest.fn();
const PNG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const rendered = new Blob([PNG, 'raster'], { type: 'image/png' });
const picture = document.createElement('img');

const ready = (type: ImageType): Extract<ImageData, { state: 'ready' }> => ({
  state: 'ready',
  type,
  picture,
  dims: { width: 7, height: 3 },
  size: 23,
});

beforeEach(() => {
  useClipboardRefusal.setState({ image: false, text: false });
  write.mockReset().mockResolvedValue(undefined);
  drawImage.mockClear();
  Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: Item });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
  jest.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(rendered));
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'ClipboardItem');
  Reflect.deleteProperty(navigator, 'clipboard');
  jest.restoreAllMocks();
});

function read(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
}

it('gives the clipboard the exact original PNG bytes', async () => {
  const original = new Blob([PNG, 'original'], { type: 'image/png' });
  await writeImage({ ...ready('png'), original });
  const [[item]] = write.mock.calls[0];
  expect(item.types).toEqual(['image/png']);
  expect(await read(await item.getType('image/png'))).toEqual(await read(original));
  expect(drawImage).not.toHaveBeenCalled();
});

it.each(['jpeg', 'gif', 'webp', 'bmp', 'ico'] as const)(
  'copies %s from the decoded picture as PNG',
  async type => {
    const writing = writeImage(ready(type));
    expect(write).toHaveBeenCalledTimes(1);
    await writing;
    const [[item]] = write.mock.calls[0];
    expect(item.types).toEqual(['image/png']);
    expect(drawImage).toHaveBeenCalledWith(picture, 0, 0, 7, 3);
    expect(await read(await item.getType('image/png'))).toEqual(await read(rendered));
  }
);

it('copies SVG markup and its rendering in the same item', async () => {
  const markup = '<svg width="7" height="3"><title>α</title></svg>';
  const bytes = new TextEncoder().encode(markup);
  const parts = [bytes.slice(0, 33), bytes.slice(33)];
  await writeImage({ ...ready('svg'), svgParts: parts });
  expect(svgText(parts)).toBe(markup);
  const [items] = write.mock.calls[0];
  expect(items).toHaveLength(1);
  expect(items[0].types).toEqual(['image/png', 'text/plain']);
  expect(await read(await items[0].getType('text/plain'))).toEqual(bytes);
  expect(await read(await items[0].getType('image/png'))).toEqual(await read(rendered));
});

it('reports a tainted canvas without disabling the next original PNG copy', async () => {
  drawImage.mockImplementationOnce(() => {
    throw new DOMException('Tainted canvas', 'SecurityError');
  });
  write.mockImplementationOnce(async items => {
    await items[0].getType('image/png');
  });
  await expect(writeImage(ready('svg'))).rejects.toMatchObject({
    kind: 'encode',
    message: 'Tainted canvas',
  });
  expect(useClipboardRefusal.getState().image).toBe(false);
  await expect(
    writeImage({ ...ready('png'), original: new Blob([PNG], { type: 'image/png' }) })
  ).resolves.toBeUndefined();
});

it('tells the user to click again if the clipboard lost focus', async () => {
  write.mockRejectedValueOnce(new DOMException('Document is not focused', 'NotAllowedError'));
  await expect(
    writeImage({ ...ready('png'), original: new Blob([PNG], { type: 'image/png' }) })
  ).rejects.toMatchObject({ kind: 'retry' });
  expect(useClipboardRefusal.getState().image).toBe(false);
});

it('remembers a clipboard refusal that arrives after encoding starts', async () => {
  jest.spyOn(document, 'hasFocus').mockReturnValue(true);
  write.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(new DOMException('Clipboard denied', 'NotAllowedError')), 0);
      })
  );
  await expect(writeImage(ready('jpeg'))).rejects.toMatchObject({ kind: 'refused' });
  expect(drawImage).toHaveBeenCalledWith(picture, 0, 0, 7, 3);
  expect(useClipboardRefusal.getState().image).toBe(true);
});

it('checks capability and carries the view’s disabled reasons through to Copy', () => {
  const reasons = { unavailable: 'host refused', tooLarge: 'copy limit', loading: 'reading' };
  expect(canWriteImage()).toBe(true);
  expect(imageCopyBlock(ready('png'), null, true, reasons)).toBeNull();
  expect(imageCopyBlock(ready('png'), null, false, reasons)).toBe('host refused');
  expect(
    imageCopyBlock({ ...ready('svg'), own: { width: 40000, height: 40000 } }, null, true, reasons)
  ).toBe('copy limit');
  const dims = { width: 5000, height: 5000 };
  expect(imageCopyBlock({ ...ready('jpeg'), dims }, null, true, reasons)).toBe('copy limit');
  const original = new Blob([PNG], { type: 'image/png' });
  expect(imageCopyBlock({ ...ready('png'), dims, original }, null, true, reasons)).toBeNull();
  for (const reason of ['no value', 'failed', 'not an image', 'over limit']) {
    expect(imageCopyBlock({ state: 'idle' }, reason, true, reasons)).toBe(reason);
  }
  expect(imageCopyBlock({ state: 'reading', read: 20 }, null, true, reasons)).toBe('reading');
  Reflect.deleteProperty(navigator, 'clipboard');
  expect(canWriteImage()).toBe(false);
  expect(write).not.toHaveBeenCalled();
});
