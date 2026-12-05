import {
  copyInChunks,
  extensionOf,
  isUtf8,
  safeBaseName,
  saveBlocked,
  suggestedName,
} from './save-value';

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

describe('Save the data as a file…: greyed with a reason', () => {
  const ok = { wired: true, missingInput: false, cancelled: false, failed: false };
  it('needs a value that didn’t fail', () => {
    expect(saveBlocked(ok)).toBeNull();
    expect(saveBlocked({ ...ok, wired: false })).toBe('noValue');
    expect(saveBlocked({ ...ok, missingInput: true })).toBe('noValue');
    expect(saveBlocked({ ...ok, cancelled: true })).toBe('cancelled');
    expect(saveBlocked({ ...ok, failed: true })).toBe('failed');
  });
});

describe('Save the data as a file…: the chunked write', () => {
  /** A value of `size` bytes (each its offset's low byte) and a writer that records each write */
  function stub(size: number, knownSize: boolean) {
    const value = Uint8Array.from({ length: size }, (_, i) => i & 255);
    const reads: [number, number][] = [];
    const writes: { at: number; length: number; last: boolean }[] = [];
    const file = new Uint8Array(size);
    let held = 0;
    let most = 0;
    const read = (offset: number, length: number) => {
      reads.push([offset, length]);
      const w = value.slice(offset, Math.min(size, offset + length));
      held += w.length;
      most = Math.max(most, held);
      return Promise.resolve(w);
    };
    const write = (at: number, bytes: Uint8Array, last: boolean) => {
      writes.push({ at, length: bytes.length, last });
      file.set(bytes, at);
      held -= bytes.length;
      return Promise.resolve();
    };
    return {
      value,
      reads,
      writes,
      file,
      read,
      write,
      size: knownSize ? size : null,
      most: () => most,
    };
  }

  it('writes each window at its offset before reading the next, and ends the file', async () => {
    const s = stub(10_000, true);
    const n = await copyInChunks(s.read, s.write, s.size, null, 4096);
    expect(n).toBe(10_000);
    expect(s.file).toEqual(s.value);
    expect(s.reads).toEqual([
      [0, 4096],
      [4096, 4096],
      [8192, 1808],
    ]);
    expect(s.writes.map(w => w.at)).toEqual([0, 4096, 8192, 10_000]);
    expect(s.writes.at(-1)).toEqual({ at: 10_000, length: 0, last: true });
    // At most one window is held at a time
    expect(s.most()).toBe(4096);
  });

  it('stops at the first short window when the size isn’t known', async () => {
    const s = stub(8192, false);
    await copyInChunks(s.read, s.write, s.size, null, 4096);
    expect(s.reads).toEqual([
      [0, 4096],
      [4096, 4096],
      [8192, 4096],
    ]);
    expect(s.file).toEqual(s.value);
    expect(s.writes.filter(w => w.last)).toEqual([{ at: 8192, length: 0, last: true }]);
  });

  it('writes the window already read first, without reading it again', async () => {
    const s = stub(6000, true);
    await copyInChunks(s.read, s.write, s.size, s.value.slice(0, 4096), 4096);
    expect(s.reads).toEqual([[4096, 1904]]);
    expect(s.file).toEqual(s.value);
  });

  it('empties the file for an empty value', async () => {
    const s = stub(0, true);
    expect(await copyInChunks(s.read, s.write, s.size, new Uint8Array(0), 4096)).toBe(0);
    expect(s.writes).toEqual([{ at: 0, length: 0, last: true }]);
  });

  it('stops when the save is cancelled', async () => {
    const s = stub(10_000, true);
    let n = 0;
    await expect(copyInChunks(s.read, s.write, s.size, null, 4096, () => ++n > 2)).rejects.toThrow(
      'cancelled'
    );
    expect(s.writes.some(w => w.last)).toBe(false);
  });
});
