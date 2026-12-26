/** Firefox's copies of the files picked for links: one for each pick, gone with their page */
import { pickedHandle, sweepPicked } from './web-storage';

const files = new Set<string>();
const locks = new Set<string>();

beforeAll(() => {
  const dir = {
    keys: async function* () {
      for (const name of [...files]) yield await Promise.resolve(name);
    },
    getFileHandle: (name: string) => {
      files.add(name);
      return Promise.resolve({ name });
    },
    removeEntry: (name: string) => Promise.resolve(files.delete(name)),
    getDirectoryHandle: () => Promise.resolve(dir),
  };
  Object.assign(navigator, {
    storage: { getDirectory: () => Promise.resolve(dir) },
    locks: {
      query: () => Promise.resolve({ held: [...locks].map(name => ({ name })), pending: [] }),
      request: (name: string, held: () => Promise<never>) => {
        locks.add(name);
        return held();
      },
    },
  });
});
afterAll(() => {
  for (const name of ['storage', 'locks']) Reflect.deleteProperty(navigator, name);
});

it('gives each pick its own file, and a start removes those of pages that are gone', async () => {
  const first = await pickedHandle();
  const second = await pickedHandle();
  expect(first.name).not.toBe(second.name);
  locks.add('bm-picked-0123456789abcdef');
  const others = ['picked-0123456789abcdef-1', 'doc-1.bitsmixer.bineye', 'edit-doc-1-s-1.bin'];
  const gone = ['picked-fedcba9876543210-1', 'picked-doc-1-source-2'];
  for (const name of [...others, ...gone]) files.add(name);
  await sweepPicked();
  expect([...files]).toEqual([first.name, second.name, ...others]);
});
