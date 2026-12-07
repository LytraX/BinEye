import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { themeColor } from '@shared/theme/theme';
import { ENTROPY_ITEM } from '../entropy/entropy-model';
import { readReportViewExport } from './report-view-export';
import { reportPalette } from './report-palette';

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
