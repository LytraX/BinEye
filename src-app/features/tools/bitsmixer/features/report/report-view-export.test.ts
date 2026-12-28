import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { themeColor } from '@shared/theme/theme';
import {
  FIELD_TYPE,
  FLAG,
  FORMAT,
  ITEM_SIZE,
  TRAILER_SCATTERED,
  TRAILER_SIZE,
} from '@shared/tools/bitsmixer/record/record';
import { ENTROPY_ITEM } from '@shared/tools/bitsmixer/entropy/entropy-model';
import { canvasPictures } from './report-pictures';
import { readReportViewExport } from '@shared/tools/bitsmixer/report/view-export';
import { reportPalette } from '@shared/tools/bitsmixer/report/palette';

jest.mock('@shared/theme/theme', () => ({
  ...jest.requireActual<object>('@shared/theme/theme'),
  themeColor: jest.fn(),
}));

// Three blocks of entropy 1, 4 and 8, then the list's trailer
const entropies = (() => {
  const bytes = new Uint8Array(3 * ENTROPY_ITEM + 64);
  const view = new DataView(bytes.buffer);
  [1, 4, 8].forEach((value, i) => {
    bytes.set([1, 1, 64, 0], i * ENTROPY_ITEM);
    view.setFloat64(i * ENTROPY_ITEM + 4, value, true);
  });
  return bytes;
})();

const client = {
  request: (node: string, port: string) => ({
    result: Promise.resolve(
      port === 'blocks'
        ? { bytes: entropies, offset: 0, size: entropies.length, state: 'done' }
        : { bytes: new Uint8Array(1), offset: 0, size: 3 * 4096, state: 'done' }
    ),
    cancel: () => undefined,
  }),
} as unknown as BmClient;

/** Every draw call and colour set on the canvas, in order: what its pixels follow from */
function recordCanvas(log: string[]) {
  const context = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: unknown[]) =>
          log.push(`${name}(${args.join(',')})`),
      set: (_target, name: string, value) => {
        log.push(`${name}=${String(value)}`);
        return true;
      },
    }
  );
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA');
}

it('draws the Entropy picture in the page’s own colours on its background, whatever the theme', async () => {
  const drawn: string[][] = [];
  for (const theme of ['#dark-theme', '#light-theme']) {
    (themeColor as jest.Mock).mockReturnValue(theme);
    const log: string[] = [];
    recordCanvas(log);
    const value = await readReportViewExport(
      client,
      'report',
      'in:score',
      'view',
      { resultId: 'source', port: 'out', type: 'bytes' } as Parameters<
        typeof readReportViewExport
      >[4],
      {
        view: 'entropy',
        height: 240,
        mode: 'entropy',
        blockSize: 4096,
        encoding: 'auto',
        zoom: 'fit',
      },
      canvasPictures,
      new AbortController().signal
    );
    expect(value).toEqual({ kind: 'image', data: 'data:image/png;base64,AA' });
    drawn.push(log);
    jest.restoreAllMocks();
  }
  expect(drawn[0]).toEqual(drawn[1]);
  // The background first, then the page's colours only
  expect(drawn[0].slice(0, 2)).toEqual([`fillStyle=${reportPalette.bg}`, 'fillRect(0,0,720,240)']);
  expect(drawn[0].join()).not.toContain('theme');
  expect(drawn[0]).toContain(`fillStyle=${reportPalette.link}`);
});

it('shows the pixels of an image at the slot’s zoom, and a file’s picture at 16× at most', async () => {
  const png = new Uint8Array(33);
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 1]);
  const file = {
    request: () => ({
      result: Promise.resolve({ bytes: png, size: png.length, state: 'done' }),
      cancel: jest.fn(),
    }),
  } as unknown as Parameters<typeof readReportViewExport>[0];
  const zooms: unknown[] = [];
  for (const type of ['bytes', 'image'])
    await readReportViewExport(
      file,
      'report',
      'in:picture',
      'view',
      { resultId: 'source', port: 'out', type } as Parameters<typeof readReportViewExport>[4],
      {
        view: 'image',
        height: 240,
        mode: 'entropy',
        blockSize: 4096,
        encoding: 'auto',
        zoom: 40,
      },
      {
        ...canvasPictures,
        image: ({ settings }) => {
          zooms.push(settings.zoom);
          return Promise.resolve({ kind: 'image', data: '' });
        },
      },
      new AbortController().signal
    );
  expect(zooms).toEqual([16, 40]);
});

/**
 * A Fields record of one byte, 8, read as `u8 method` with an enum whose 8 is `deflate`: its names,
 * its one table, its two items (the field, the struct), the trailer
 */
function enumRecord(): Uint8Array {
  const enc = new TextEncoder();
  const names = enc.encode('"method""deflate"');
  const namesAt = 1;
  const tablesAt = namesAt + names.length;
  const table = new Uint8Array(4 + 8 + 16);
  const tv = new DataView(table.buffer);
  tv.setUint32(0, 4, true);
  tv.setUint32(8, 1, true);
  tv.setBigUint64(12, 8n, true);
  tv.setUint32(20, 8, true);
  tv.setUint32(24, 9, true);
  const itemsOffset = tablesAt + table.length;
  const items = new Uint8Array(2 * ITEM_SIZE);
  const iv = new DataView(items.buffer);
  items[0] = 3;
  items[1] = FLAG.integer;
  iv.setUint32(8, 1, true);
  iv.setUint16(14, FIELD_TYPE.u8, true);
  iv.setUint32(16, 1, true);
  iv.setUint32(28, 8, true);
  items[ITEM_SIZE] = 6;
  iv.setUint32(ITEM_SIZE + 8, 1, true);
  iv.setUint32(ITEM_SIZE + 16, 1, true);
  const t = new Uint8Array(TRAILER_SIZE);
  const v = new DataView(t.buffer);
  t.set(enc.encode('BMR1'));
  v.setUint16(4, 2, true);
  v.setUint16(6, FORMAT.fields, true);
  v.setUint32(8, 2, true);
  v.setUint32(16, 1, true);
  v.setUint32(24, itemsOffset, true);
  v.setUint32(36, TRAILER_SCATTERED, true);
  v.setUint32(40, namesAt, true);
  v.setUint32(48, tablesAt, true);
  v.setUint32(56, 1, true);
  const all = new Uint8Array(itemsOffset + items.length + TRAILER_SIZE);
  all[0] = 8;
  all.set(names, namesAt);
  all.set(table, tablesAt);
  all.set(items, itemsOffset);
  all.set(t, itemsOffset + items.length);
  return all;
}

it("exports a Fields record's enum field with its name, as the Tree view shows it", async () => {
  const data = enumRecord();
  const records = {
    request: (_node: string, _port: string, offset: number, n: number) => ({
      result: Promise.resolve({
        bytes: data.slice(offset, offset + n),
        offset,
        size: data.length,
        state: 'done',
      }),
      cancel: () => undefined,
    }),
  } as unknown as BmClient;
  const value = await readReportViewExport(
    records,
    'report',
    'in:fields',
    'view',
    { resultId: 'reader', port: 'out', type: 'record' } as Parameters<
      typeof readReportViewExport
    >[4],
    { view: 'tree' } as Parameters<typeof readReportViewExport>[5],
    canvasPictures,
    new AbortController().signal
  );
  expect(value).toMatchObject({ kind: 'code' });
  expect((value as { text: string }).text.split('\n')[1]).toBe('  method: 0x8 (deflate)');
});

it("exports a Fields record's enum field in bare hex when its tables can't be read", async () => {
  const data = enumRecord();
  const tablesAt = 1 + '"method""deflate"'.length;
  const records = {
    request: (_node: string, _port: string, offset: number, n: number) => ({
      // Every read of the tables' bytes fails; the rest of the record reads
      result:
        offset === tablesAt
          ? Promise.reject(new Error('the read failed'))
          : Promise.resolve({
              bytes: data.slice(offset, offset + n),
              offset,
              size: data.length,
              state: 'done',
            }),
      cancel: () => undefined,
    }),
  } as unknown as BmClient;
  const value = await readReportViewExport(
    records,
    'report',
    'in:fields',
    'view',
    { resultId: 'reader', port: 'out', type: 'record' } as Parameters<
      typeof readReportViewExport
    >[4],
    { view: 'tree' } as Parameters<typeof readReportViewExport>[5],
    canvasPictures,
    new AbortController().signal
  );
  expect(value).toMatchObject({ kind: 'code' });
  expect((value as { text: string }).text.split('\n')[1]).toBe('  method: 0x8');
});
