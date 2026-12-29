/**
 * A list written as files into a folder: what is asked and when, what is written under which name,
 * what a stop leaves, and which files are said to be from before
 */
import '@i18n';
import { ask } from '@shared/ui/dialog-system/ask';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { readListInfo, readListItem } from '@shared/tools/bitsmixer/list-read';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useSaveNotice } from './save-notice-store';
import { writeList, type ListFolder } from './save-list';
import { SaidError } from './save-value';

const GIF = new TextEncoder().encode('GIF89a\u0001\u0001');
const SIZE = 10;
const mockWrite = jest.fn();
let mockValue: object;

jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: jest.fn() }));
jest.mock('@shared/tools/bitsmixer/list-read', () => ({
  readListInfo: jest.fn(),
  readListItem: jest.fn(),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        generation: mockSynced(),
        request: () => ({ result: Promise.resolve({ bytes: GIF }) }),
      }),
  },
}));
const mockSynced = () => useEngineStore.getState().synced;
jest.mock('./save-monitor', () => ({
  ...jest.requireActual<object>('./save-monitor'),
  valueOf: () => mockValue,
}));

/** A folder with these files, which refuses as the hosts do */
function folderOf(names: string[], over: Partial<ListFolder> = {}) {
  const files = new Set(names);
  const folder: ListFolder = {
    identity: 'C:/frames',
    name: 'frames',
    caseSensitive: false,
    names: () => Promise.resolve([...files]),
    write: async (name, replace, fill) => {
      if (files.has(name) && !replace) throw new Error(`${name} is there`);
      await fill({ writeValue: mockWrite } as unknown as Parameters<typeof fill>[0], name);
      files.add(name);
    },
    ...over,
  };
  return { folder, files };
}

function listOf(count: number, item: 'bytes' | 'image' = 'bytes') {
  mockValue = { type: `list<${item}>`, node: 'list', port: undefined, endPort: 'out' };
  jest.mocked(readListInfo).mockImplementation((_client, node) =>
    Promise.resolve({
      item: node === 'list' ? item : 'bytes',
      count,
      indexOffset: count * SIZE,
    } as Awaited<ReturnType<typeof readListInfo>>)
  );
  jest
    .mocked(readListItem)
    .mockImplementation((_client, _node, _port, _info, index, length = 0) =>
      Promise.resolve({ index, offset: index * SIZE, length: SIZE, head: GIF.subarray(0, length) })
    );
}

const save = (folder: ListFolder, node = 'save') => writeList(node, 'ball', folder);
const answers = (...given: boolean[]) => {
  jest.mocked(ask).mockReset();
  for (const one of given) jest.mocked(ask).mockResolvedValueOnce(one);
};

beforeEach(() => {
  answers();
  mockWrite
    .mockReset()
    .mockImplementation((_node, _port, _offset, length: number) =>
      Promise.resolve({ written: length })
    );
  // Another document: nothing is known of its folders
  useDocStore.setState({ docId: `doc-${Math.random()}` });
});

it('numbers the files by the longest number, each with the ending of its own bytes', async () => {
  listOf(12);
  const { folder, files } = folderOf([]);
  expect(await save(folder)).toEqual({ count: 12, size: 12 * SIZE, remaining: 0 });
  expect([...files].slice(0, 2)).toEqual(['ball-01.gif', 'ball-02.gif']);
  expect([...files].at(-1)).toBe('ball-12.gif');
  expect(ask).not.toHaveBeenCalled();
  expect(useSaveNotice.getState().runs).toEqual([]);
});

it('writes the pictures of a list from its PNG files', async () => {
  listOf(2, 'image');
  const { folder, files } = folderOf([]);
  await save(folder);
  expect([...files]).toEqual(['ball-1.png', 'ball-2.png']);
  expect(new Set(mockWrite.mock.calls.map(([node]: unknown[]) => node))).toEqual(
    new Set([imageOpId('png', 'list', 'out')])
  );
});

it('asks before it replaces files, and not again for those it wrote', async () => {
  listOf(3);
  const { folder } = folderOf(['Ball-2.GIF', 'ball-2.txt']);
  answers(false);
  expect(await save(folder)).toBeNull();
  expect(mockWrite).not.toHaveBeenCalled();
  answers(true);
  expect(await save(folder)).toMatchObject({ count: 3 });
  expect(jest.mocked(ask).mock.calls[0][0].content).toBe(
    '1 of these 3 files is in frames already. Replace it?'
  );
  answers();
  expect(await save(folder)).toMatchObject({ count: 3 });
  expect(ask).not.toHaveBeenCalled();
});

it('asks for another node, whose files these are not', async () => {
  listOf(3);
  const { folder } = folderOf([]);
  await save(folder);
  answers(false);
  expect(await save(folder, 'other')).toBeNull();
  expect(ask).toHaveBeenCalledTimes(1);
});

it('asks once about more than a thousand files, and again when there are more', async () => {
  listOf(1001);
  const { folder } = folderOf([]);
  answers(false);
  expect(await save(folder)).toBeNull();
  answers(true);
  expect(await save(folder)).toMatchObject({ count: 1001 });
  answers();
  expect(await save(folder)).toMatchObject({ count: 1001 });
  expect(ask).not.toHaveBeenCalled();
  listOf(1002);
  answers(false);
  expect(await save(folder)).toBeNull();
  expect(ask).toHaveBeenCalledTimes(1);
});

it('says how many files of a longer list are left, those with wider numbers too', async () => {
  const { folder } = folderOf(['ball-01.gif', 'ball-12.gif', 'other-01.gif', 'ball.gif']);
  listOf(3);
  expect(await save(folder)).toMatchObject({ remaining: 2 });
});

it('keeps the whole files of a save that stops, and says how many', async () => {
  listOf(5);
  const { folder, files } = folderOf([]);
  const stopping: ListFolder = {
    ...folder,
    write: async (name, ...rest) => {
      if (name === 'ball-3.gif') useSaveNotice.getState().runs[0].cancel();
      await folder.write(name, ...rest);
    },
  };
  await expect(save(stopping)).rejects.toThrow('Stopped after 2 of 5 files.');
  expect([...files]).toEqual(['ball-1.gif', 'ball-2.gif']);
  expect(useSaveNotice.getState().runs).toEqual([]);
});

it('says why it failed, and lets the folder be written again', async () => {
  listOf(2);
  const { folder } = folderOf([], {
    write: () => Promise.reject(new SaidError('The disk is full')),
  });
  await expect(save(folder)).rejects.toThrow(
    'Stopped after 0 of 2 files, at ball-1.gif. The disk is full'
  );
  expect(await save(folderOf([]).folder)).toMatchObject({ count: 2 });
});

it('writes nothing of an empty list', async () => {
  listOf(0);
  const { folder, files } = folderOf([]);
  expect(await save(folder)).toBeNull();
  expect(files.size).toBe(0);
});
