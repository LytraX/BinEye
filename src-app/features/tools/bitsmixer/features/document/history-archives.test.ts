import {
  forgetHistoryArchive,
  recordHistoryArchive,
  sweepHistoryArchives,
  type ArchiveHost,
  type ArchiveStorage,
} from './history-archives';

const KEY = 'bineye.bitsmixer.historyArchives';

function storage(): ArchiveStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

function host(files: Record<string, string>, busy: string[] = []) {
  const removed: string[] = [];
  const api: ArchiveHost = {
    state: id =>
      Promise.resolve(!(id in files) ? 'gone' : busy.includes(files[id]) ? 'held' : 'free'),
    remove: id => {
      removed.push(id);
      delete files[id];
      return Promise.resolve();
    },
  };
  return { api, removed, files };
}

describe('the desktop history archives', () => {
  it('removes the ones left by a window that ended and forgets them', async () => {
    const s = storage();
    recordHistoryArchive(s, 'old-1');
    recordHistoryArchive(s, 'old-2');
    const h = host({ 'old-1': 'f1', 'old-2': 'f2' });
    expect(await sweepHistoryArchives(s, h.api)).toEqual(['old-1', 'old-2']);
    expect(h.removed).toEqual(['old-1', 'old-2']);
    expect(Object.keys(h.files)).toEqual([]);
    expect(s.items.get(KEY)).toBe('[]');
  });

  it('leaves one another window holds open, and this window own', async () => {
    const s = storage();
    recordHistoryArchive(s, 'held');
    recordHistoryArchive(s, 'mine');
    recordHistoryArchive(s, 'gone');
    const h = host({ held: 'fh', mine: 'fm' }, ['fh']);
    expect(await sweepHistoryArchives(s, h.api, id => id === 'mine')).toEqual([]);
    expect(h.removed).toEqual([]);
    expect(JSON.parse(s.items.get(KEY) as string)).toEqual(['held', 'mine']);
  });

  it('forgets a container its window removed', () => {
    const s = storage();
    recordHistoryArchive(s, 'a');
    recordHistoryArchive(s, 'a');
    recordHistoryArchive(s, 'b');
    forgetHistoryArchive(s, 'a');
    expect(JSON.parse(s.items.get(KEY) as string)).toEqual(['b']);
  });

  it('reads a damaged record as empty', async () => {
    const s = storage();
    s.setItem(KEY, '{nope');
    expect(await sweepHistoryArchives(s, host({}).api)).toEqual([]);
  });
});
