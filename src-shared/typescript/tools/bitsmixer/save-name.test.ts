import { isSaveEntryName } from './save-entry-name';
import { extensionOf, isUtf8, listSaveName, safeBaseName, suggestedName } from './save-name';

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

describe('Save the data as a file…: the suggested name', () => {
  it('gives an image its own extension', () => {
    expect(extensionOf(PNG, true)).toBe('.png');
    expect(extensionOf(enc('<svg xmlns="http://www.w3.org/2000/svg"/>'), true)).toBe('.svg');
    expect(extensionOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), true)).toBe('.jpg');
    expect(extensionOf(enc('GIF89a\x01\x00\x01\x00'), true)).toBe('.gif');
    expect(extensionOf(enc('RIFF\x00\x00\x00\x00WEBPVP8 '), true)).toBe('.webp');
    // "BM", the file's size (54), then a 40-byte DIB header's size at 14
    const bmp = new Uint8Array(54);
    bmp.set([0x42, 0x4d, 54]);
    bmp[14] = 40;
    expect(extensionOf(bmp, true)).toBe('.bmp');
    // One icon: its directory entry's size (100) at 14, its data's offset (22) at 18
    const ico = new Uint8Array(22);
    ico.set([0, 0, 1, 0, 1, 0]);
    ico[14] = 100;
    ico[18] = 22;
    expect(extensionOf(ico, true)).toBe('.ico');
  });

  it('gives JSON .json, other UTF-8 .txt, and anything else .bin', () => {
    expect(extensionOf(enc(' {"a": [1, 2]}\n'), true)).toBe('.json');
    expect(extensionOf(enc('[1, 2'), true)).toBe('.txt');
    expect(extensionOf(enc('{"a": 1, "b": "cut her'), false)).toBe('.json');
    expect(extensionOf(enc('Γειά σου'), true)).toBe('.txt');
    expect(extensionOf(new Uint8Array([0x41, 0xff, 0x42]), true)).toBe('.bin');
    expect(extensionOf(new Uint8Array(0), true)).toBe('.bin');
  });

  it('distinguishes text whitespace from other C0 controls in the sampled bytes', () => {
    expect(extensionOf(enc('hello\tworld\r\n'), true)).toBe('.txt');
    expect(extensionOf(new Uint8Array(1024 * 1024), false)).toBe('.bin');
    for (let b = 0; b < 0x20; b++) {
      if (b === 9 || b === 10 || b === 13) continue;
      expect(extensionOf(Uint8Array.of(0x5b, b), false)).toBe('.bin');
    }
  });

  it('lets a window end inside a character, never a whole value', () => {
    const cut = enc('ab€').subarray(0, 4);
    expect(isUtf8(cut, true)).toBe(true);
    expect(isUtf8(cut, false)).toBe(false);
    expect(extensionOf(cut, false)).toBe('.txt');
    // Overlong forms and surrogates aren't UTF-8
    expect(isUtf8(new Uint8Array([0xc0, 0x80]), true)).toBe(false);
    expect(isUtf8(new Uint8Array([0xed, 0xa0, 0x80]), true)).toBe(false);
    expect(isUtf8(new Uint8Array([0xf4, 0x90, 0x80, 0x80]), true)).toBe(false);
    expect(isUtf8(enc('𝄞'), false)).toBe(true);
  });

  it('names the file after the monitor, else the node upstream, made safe', () => {
    expect(suggestedName(null, 'Generate QR', '.png')).toBe('Generate QR.png');
    expect(suggestedName('My view', 'Generate QR', '.png')).toBe('My view.png');
    expect(suggestedName(null, 'photo.png', '.png')).toBe('photo.png');
    expect(suggestedName(null, 'a/b:c*?', '.txt')).toBe('a-b-c-.txt');
    expect(suggestedName(null, '', '.bin')).toBe('data.bin');
    expect(safeBaseName('..hidden. ')).toBe('hidden');
    expect(safeBaseName('x'.repeat(300))).toHaveLength(120);
  });
});

it('numbers an item using the last item’s width and its own extension', () => {
  expect(listSaveName('ball.png', undefined, '.png', 6, 48).name).toBe('ball-07.png');
  expect(listSaveName(undefined, 'ball', '.gif', 6, 9).name).toBe('ball-7.gif');
  expect(listSaveName('a/b:c*?', undefined, '.txt', 0, 1).name).toBe('a-b-c--1.txt');
  expect(listSaveName('x'.repeat(64), undefined, '.bin', 0, 1).name).toBe(
    `${'x'.repeat(64)}-1.bin`
  );
  expect(listSaveName('AUX.jpg', undefined, '.png', 0, 1).name).toBe('_AUX.jpg-1.png');
});

it.each(['..', 'a/b', 'a\\b', 'a\nb', 'C:stream', 'NUL.txt', 'LPT².jpg', 'a.', 'a '])(
  'refuses a name a host cannot safely open (%s)',
  name => expect(isSaveEntryName(name)).toBe(false)
);
