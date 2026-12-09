import { DROP_GAP, DROP_STEP, dragFileCount, droppedFiles, planDrop } from './file-drop';

const input = { x: 100, y: 200, width: 600, height: 150 };

describe('files dropped on the sheet', () => {
  it('one file on an Input loads into it; no File node', () => {
    expect(planDrop(['a.txt'], { x: 300, y: 250 }, input)).toEqual({
      load: 'a.txt',
      fileNodes: [],
    });
  });

  it('several on an Input: the first loads, the others make File nodes beside it', () => {
    expect(planDrop(['a', 'b', 'c'], { x: 300, y: 250 }, input)).toEqual({
      load: 'a',
      fileNodes: [
        { file: 'b', at: { x: 700 + DROP_GAP, y: 200 } },
        { file: 'c', at: { x: 700 + DROP_GAP, y: 200 + DROP_STEP } },
      ],
    });
  });

  it('on the sheet or another node: a File node for each, where they were dropped', () => {
    expect(planDrop(['a', 'b'], { x: 300, y: 250 }, null)).toEqual({
      load: null,
      fileNodes: [
        { file: 'a', at: { x: 260, y: 238 } },
        { file: 'b', at: { x: 260, y: 238 + DROP_STEP } },
      ],
    });
  });
});

/** A drop's data as Chrome gives it: a File for every item, a folder's too (size 0 on Windows) */
function dropData(entries: { name: string; folder?: boolean }[], withEntries = true) {
  const files = entries.map(e => new File(e.folder ? [] : ['x'], e.name));
  return {
    files,
    items: entries.map((e, i) => ({
      kind: 'file',
      getAsFile: () => files[i],
      ...(withEntries
        ? { webkitGetAsEntry: () => ({ isDirectory: !!e.folder, isFile: !e.folder }) }
        : {}),
    })),
  };
}

describe('what a drop carries', () => {
  it('leaves folders out, counted, and keeps the files in their order', () => {
    const dropped = droppedFiles(
      dropData([{ name: 'a.txt' }, { name: 'logs', folder: true }, { name: 'b.bin' }])
    );
    expect(dropped.files.map(f => f.name)).toEqual(['a.txt', 'b.bin']);
    expect(dropped.folders).toBe(1);
    // On an Input the first file loads, never the folder
    expect(planDrop(dropped.files, { x: 0, y: 0 }, input).load?.name).toBe('a.txt');
  });

  it('a drop of only folders carries no file', () => {
    const dropped = droppedFiles(dropData([{ name: 'logs', folder: true }]));
    expect(dropped).toEqual({ files: [], folders: 1 });
    expect(planDrop(dropped.files, { x: 0, y: 0 }, input)).toEqual({ load: null, fileNodes: [] });
  });

  it('takes every file when the browser tells no folders apart', () => {
    const dropped = droppedFiles(dropData([{ name: 'a.txt' }, { name: 'b.txt' }], false));
    expect(dropped.files.map(f => f.name)).toEqual(['a.txt', 'b.txt']);
    expect(dropped.folders).toBe(0);
  });

  it('ignores items that are not files (text dragged along)', () => {
    const data = dropData([{ name: 'a.txt' }]);
    const text = { kind: 'string', getAsFile: () => null };
    const dropped = droppedFiles({ files: data.files, items: [text, ...data.items] });
    expect(dropped.files.map(f => f.name)).toEqual(['a.txt']);
  });
});

describe('the files a drag carries while it is dragged', () => {
  it('counts only its items of kind file, not a link or text dragged along', () => {
    expect(dragFileCount([{ kind: 'file' }, { kind: 'string' }, { kind: 'file' }])).toBe(2);
    expect(dragFileCount([{ kind: 'string' }])).toBe(0);
  });
});

describe('an image dropped on a Report placeholder', () => {
  it('is the first file, never a folder dropped before it', () => {
    const dropped = droppedFiles(dropData([{ name: 'shots', folder: true }, { name: 'a.png' }]));
    expect(dropped.files[0]?.name).toBe('a.png');
    expect(droppedFiles(dropData([{ name: 'shots', folder: true }])).files[0]).toBeUndefined();
  });
});
