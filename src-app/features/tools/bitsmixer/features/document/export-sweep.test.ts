/**
 * The start's sweep of chain exports' scratch files: only those old enough go, so another tab's
 * export in progress (its save dialog open, its download reading the file) keeps its file.
 */
import { EXPORT_SCRATCH_AGE_MS, oldExports, sweepExports } from './web-storage';

const NOW = 1_800_000_000_000;

describe('the export scratch files a start removes', () => {
  it('takes the old ones by the time in their names, and leaves fresh ones and other files', () => {
    const fresh = `chains-export-${NOW - 1000}-1.bitsmixer.bineye`;
    const edge = `chains-export-${NOW - EXPORT_SCRATCH_AGE_MS}-2.bitsmixer.bineye`;
    const old = `chains-export-${NOW - EXPORT_SCRATCH_AGE_MS - 1}-3.bitsmixer.bineye`;
    const names = [fresh, edge, old, 'chains-export-x.bitsmixer.bineye', 'doc-1.bitsmixer.bineye'];
    expect(oldExports(names, NOW)).toEqual([old]);
  });

  it('removes an old file from the private folder and keeps a fresh one', async () => {
    const files = new Set([
      `chains-export-${NOW - 30_000}-1.bitsmixer.bineye`,
      `chains-export-${NOW - 3_600_000}-2.bitsmixer.bineye`,
      'doc-1.bitsmixer.bineye',
    ]);
    const docs = {
      keys: () => {
        const names = [...files];
        return (async function* () {
          for (const name of names) yield await Promise.resolve(name);
        })();
      },
      removeEntry: (name: string) => {
        files.delete(name);
        return Promise.resolve();
      },
    };
    const folder = { getDirectoryHandle: () => Promise.resolve(docs) };
    const storage = {
      getDirectory: () => Promise.resolve({ getDirectoryHandle: () => Promise.resolve(folder) }),
    };
    Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });
    try {
      expect(await sweepExports(NOW)).toBe(1);
      expect([...files]).toEqual([
        `chains-export-${NOW - 30_000}-1.bitsmixer.bineye`,
        'doc-1.bitsmixer.bineye',
      ]);
    } finally {
      Reflect.deleteProperty(navigator, 'storage');
    }
  });
});
