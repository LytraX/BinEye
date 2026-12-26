import { type Clipboard, hexOnly, pastedKind } from './pasted';
import type { DropItem } from './file-drop';

const file = (name: string, type = '') => new File(['x'], name, { type });

/** `entry`: what the file manager's copies have and a copied picture hasn't */
function clipboard(
  files: { file: File; entry?: 'file' | 'folder' }[],
  text = '',
  html = ''
): Clipboard {
  const items: DropItem[] = files.map(({ file: f, entry }) => ({
    kind: 'file',
    getAsFile: () => f,
    webkitGetAsEntry: () => (entry ? { isDirectory: entry === 'folder' } : null),
  }));
  return {
    files: files.map(f => f.file),
    items,
    getData: type => (type === 'text/plain' ? text : type === 'text/html' ? html : ''),
  };
}

const PICTURE = file('image.png', 'image/png');

describe('what a paste brings', () => {
  it('takes a copied picture, with the HTML and the address some browsers put beside it', () => {
    const img = '<meta charset="utf-8"><img src="https://example.org/qr.png">';
    for (const data of [
      clipboard([{ file: PICTURE }]),
      clipboard([{ file: PICTURE }], '', img),
      clipboard([{ file: PICTURE }], 'https://example.org/qr.png', img),
      clipboard([{ file: PICTURE }], 'https://example.org/qr.png'),
    ])
      expect(pastedKind(data)).toEqual({ kind: 'picture', file: PICTURE });
  });

  it('takes the text of a spreadsheet or a word processor, not the picture of it', () => {
    const table = '<table><tr><td>https://example.org</td></tr></table>';
    expect(pastedKind(clipboard([{ file: PICTURE }], 'a\tb\n', table))).toMatchObject({
      kind: 'text',
      text: 'a\tb\n',
    });
    expect(pastedKind(clipboard([{ file: PICTURE }], 'https://example.org', table))).toMatchObject({
      kind: 'text',
    });
  });

  it('takes files, a folder left out and counted, whatever text names them', () => {
    const a = file('a b.png', 'image/png');
    const b = file('b.bin');
    for (const text of [
      '',
      'a b.png\nb.bin',
      '/home/me/a b.png\r\n/home/me/b.bin',
      'file:///home/me/a%20b.png\r\nfile:///home/me/b.bin\r\n',
    ])
      expect(pastedKind(clipboard([{ file: a, entry: 'file' }, { file: b }], text))).toEqual({
        kind: 'files',
        files: [a, b],
        folders: 0,
      });
    expect(
      pastedKind(
        clipboard([
          { file: file('src'), entry: 'folder' },
          { file: b, entry: 'file' },
        ])
      )
    ).toEqual({ kind: 'files', files: [b], folders: 1 });
    expect(pastedKind(clipboard([{ file: file('src'), entry: 'folder' }], '/home/me/src'))).toEqual(
      { kind: 'files', files: [], folders: 1 }
    );
  });

  it('keeps the name of a file that is called as a copied picture is', () => {
    expect(pastedKind(clipboard([{ file: PICTURE, entry: 'file' }]))).toEqual({
      kind: 'files',
      files: [PICTURE],
      folders: 0,
    });
  });

  it('finds nothing in an empty clipboard or in formats of others', () => {
    expect(pastedKind(clipboard([]))).toBeNull();
    expect(pastedKind(clipboard([], '', '<b>x</b>'))).toBeNull();
  });
});

describe('text that can only be hex', () => {
  const hex = (text: string) => {
    const bytes = hexOnly(text);
    return bytes && Buffer.from(bytes).toString('hex');
  };

  it.each([
    ['89 50 4E 47', '89504e47'],
    ['89:50:4e', '89504e'],
    ['89-50-4E-47', '89504e47'],
    ['de ad be ef', 'deadbeef'],
    ['  89  50\t4e \r\n 47 0d 0a\n', '89504e470d0a'],
    ['00:aa:01:\n    02:03', '00aa010203'],
    ['\\x89\\x50', '8950'],
    ['0x89 0x50', '8950'],
    ['0x89, 0x50, 0x4e', '89504e'],
    ['0x89504E47', '89504e47'],
  ])('%j is the bytes %s', (text, bytes) => expect(hex(text)).toBe(bytes));

  it.each([
    '20271',
    'deadbeef',
    '89504E470D0A1A0A',
    '0x4E47',
    '0x89504E4',
    '\\x89',
    '12:30:45',
    '10 20 30',
    '2026-12-26',
    'A4 A5',
    'be ad',
    '89 50 4E 4',
    '89 50:4E 47',
    '89 50 4E 47 PNG',
    'ab',
    '',
  ])('%j stays text', text => expect(hexOnly(text)).toBeNull());

  it('reads a long one', () => {
    expect(hexOnly('4a '.repeat(2_000_000))).toHaveLength(2_000_000);
    expect(hexOnly('\\x4a'.repeat(1_000_000))).toHaveLength(1_000_000);
    expect(hexOnly('4a '.repeat(1_000_000) + 'x')).toBeNull();
  });
});
