/**
 * Most output's default (4 GiB, from src-shared/ops/shared-params.json) and the
 * sheet: a node gets every parameter's default when it's added (sheet-store's addNode), and the
 * manifest saves the node's parameters as they are, so a sheet saved with 16 GiB holds 16 GiB and
 * reads 16 GiB again; a new node holds 4 GiB. A node saved without the parameter (a sheet from
 * before it) has none, and the engine takes the spec's default.
 */
import { specOf } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';

const GIB = 2 ** 30;
const DECOMPRESSORS = [
  'compress.deflate.decompress',
  'compress.bzip2.decompress',
  'compress.xz.decompress',
  'compress.zstd.decompress',
  'compress.archive.extract',
];

beforeEach(() => useSheetStore.getState().reset());

describe('Most output in a saved sheet', () => {
  it.each(DECOMPRESSORS)('%s: 4 GiB by default, up to 1 TiB, saved as its value', op => {
    const p = specOf(op)?.params.find(q => q.id === 'maxOutput');
    expect(p?.default).toBe(4 * GIB);
    expect(p?.max).toBe(1024 * GIB);
    const id = useSheetStore.getState().addNode({ kind: 'op', op }, { x: 0, y: 0 });
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    if (!node) throw new Error(id);
    const doc = nodeToDoc(node) as { params: Record<string, unknown> };
    expect(doc.params.maxOutput).toBe(4 * GIB);
  });

  it('a sheet saved with 16 GiB reads its 16 GiB again; one without the parameter has none', () => {
    const old = nodeFromDoc({
      id: 'n1',
      type: 'op',
      x: 0,
      y: 0,
      op: 'compress.zstd.decompress',
      opVersion: 1,
      params: { maxOutput: 16 * GIB },
    } as never);
    expect(old.kind === 'op' && old.params.maxOutput).toBe(16 * GIB);
    const older = nodeFromDoc({
      id: 'n2',
      type: 'op',
      x: 0,
      y: 0,
      op: 'compress.zstd.decompress',
      params: {},
    } as never);
    expect(older.kind === 'op' && 'maxOutput' in older.params).toBe(false);
  });
});
