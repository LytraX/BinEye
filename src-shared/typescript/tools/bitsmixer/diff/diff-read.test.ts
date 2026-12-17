import { BLOCK } from '../line-index';
import { SideLines, type ReadWindow } from './diff-read';

// Lines of 1 to 300 bytes, one of them ending on a block's last byte, one crossing two blocks, and
// a last line without a line break
function value(): { bytes: Uint8Array; lines: string[] } {
  const lines: string[] = [];
  let size = 0;
  for (let k = 0; size < BLOCK - 300; k++) {
    const line = `${'x'.repeat(k % 300)}\n`;
    lines.push(line);
    size += line.length;
  }
  lines.push(`${'y'.repeat(BLOCK - size - 1)}\n`);
  lines.push(`${'z'.repeat(BLOCK + 10)}\r\n`, 'a\r\n', 'end');
  return { bytes: new TextEncoder().encode(lines.join('')), lines };
}

function sideOf(bytes: Uint8Array): SideLines {
  // The line index: the newlines in each block, as little-endian 32-bit numbers
  const blocks = Math.ceil(bytes.length / BLOCK);
  const index = new Uint8Array(blocks * 4);
  for (let b = 0; b < blocks; b++) {
    const n = bytes.subarray(b * BLOCK, (b + 1) * BLOCK).filter(x => x === 0x0a).length;
    new DataView(index.buffer).setUint32(b * 4, n, true);
  }
  const read: ReadWindow = (node, _port, offset, length) => {
    const all = node === 'index' ? index : bytes;
    return Promise.resolve({ bytes: all.slice(offset, offset + length), size: all.length });
  };
  return new SideLines(read, { node: 'value', port: undefined }, 'index');
}

describe('SideLines.cursor', () => {
  const { bytes, lines } = value();
  const text = (b: Uint8Array) => new TextDecoder().decode(b);

  it('reads every line in order, across blocks', async () => {
    const line = sideOf(bytes).cursor();
    for (let n = 0; n < lines.length; n++) expect(text(await line(n))).toBe(lines[n]);
  });

  it('skips the lines not asked for', async () => {
    const line = sideOf(bytes).cursor();
    const asked = [3, 4, lines.length - 4, lines.length - 1];
    for (const n of asked) expect(text(await line(n))).toBe(lines[n]);
  });

  it('reads a line before the last one asked for on its own', async () => {
    const line = sideOf(bytes).cursor();
    expect(text(await line(lines.length - 2))).toBe(lines[lines.length - 2]);
    expect(text(await line(5))).toBe(lines[5]);
  });

  it('gives no bytes past the last line', async () => {
    const line = sideOf(bytes).cursor();
    expect((await line(lines.length)).length).toBe(0);
  });
});
