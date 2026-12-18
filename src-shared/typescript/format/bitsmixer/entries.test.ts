import { createManifest } from './index';
import { unreferencedEntries } from './entries';
import type { ManifestDoc } from './schema';

it('names the entries under sources/ that no source has, an unknown kind’s kept', () => {
  const sources = [
    { id: 'src-1', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
    { id: 'src-2', kind: 'file', kindVersion: 1, mode: 'embedded', entry: 'sources/src-2/1.bin' },
    { id: 'src-3', kind: 'later', entry: 'sources/src-3/1.bin' },
    { id: 'src-4', kind: 'data', kindVersion: 9, mode: 'embedded', entry: 'sources/src-4/1.bin' },
  ];
  const manifest = { ...createManifest(), sources } as unknown as ManifestDoc;
  const names = [
    'mimetype',
    'manifest.json',
    'sources/src-1/1.bin',
    'sources/src-2/1.bin',
    'sources/src-2/2.bin',
    'sources/src-3/1.bin',
    'sources/src-4/1.bin',
  ];
  expect(unreferencedEntries(names, manifest)).toEqual([
    'sources/src-1/1.bin',
    'sources/src-2/2.bin',
  ]);
});
