/** BitsMixer's backup records and side files (backups.ts), in a temp folder */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  isSideName,
  localBackupFile,
  newSideName,
  parseRecord,
  readRecord,
  RECORD_KIND,
  sweepSides,
  writeRecord,
} from './backups';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm113-backups-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('a backup record', () => {
  it('round-trips, its side file named in its own folder', async () => {
    const side = newSideName();
    expect(isSideName(side)).toBe(true);
    await writeRecord(path.join(dir, '17563774311'), {
      kind: RECORD_KIND,
      version: 1,
      side,
      size: 415033,
      gen: '5af55f83a07ba98d',
    });
    const r = await readRecord(path.join(dir, '17563774311'));
    expect(r?.record).toMatchObject({ side, size: 415033, gen: '5af55f83a07ba98d' });
    expect(r?.side).toBe(path.join(dir, side));
  });

  it('never names a file elsewhere: a path, a dot-dot, another name are refused', () => {
    const ok = { kind: RECORD_KIND, version: 1, size: 1, gen: 'g' };
    expect(parseRecord(JSON.stringify({ ...ok, side: newSideName() }))).not.toBeNull();
    for (const side of [
      '../bitsmixer-000000000000000000000000.work',
      'C:\\x\\bitsmixer-000000000000000000000000.work',
      'manifest.json',
      'bitsmixer-00.work',
    ]) {
      expect(parseRecord(JSON.stringify({ ...ok, side }))).toBeNull();
    }
    expect(parseRecord('PK\u0003\u0004 a container, not a record')).toBeNull();
    expect(parseRecord(JSON.stringify({ ...ok, side: newSideName(), version: 2 }))).toBeNull();
  });
});

describe('the sweep', () => {
  it('removes the side files no record names and no open document uses, nothing else', async () => {
    const named = newSideName();
    const used = newSideName();
    const orphan = newSideName();
    for (const n of [named, used, orphan]) fs.writeFileSync(path.join(dir, n), 'x');
    fs.writeFileSync(path.join(dir, 'other-extension-file'), 'keep');
    await writeRecord(path.join(dir, '1'), {
      kind: RECORD_KIND,
      version: 1,
      side: named,
      size: 1,
      gen: 'g',
    });
    const removed = await sweepSides(dir, new Set([path.join(dir, used)]));
    expect(removed).toEqual([orphan]);
    expect(fs.readdirSync(dir).sort()).toEqual(['1', named, 'other-extension-file', used].sort());
  });
});

describe('a backup location', () => {
  const asFile = () => '/profile/Backups/1234/bineye.bitsmixer/17563774311';

  it('is a local file for file and, on a local host, the user data scheme', () => {
    expect(localBackupFile('file', asFile, false)).toBe(asFile());
    expect(localBackupFile('file', asFile, true)).toBe(asFile());
    expect(localBackupFile('vscode-userdata', asFile, false)).toBe(asFile());
  });

  it('has no local file on a remote host or with another scheme', () => {
    expect(localBackupFile('vscode-userdata', asFile, true)).toBeNull();
    expect(localBackupFile('vscode-remote', asFile, false)).toBeNull();
    expect(localBackupFile('untitled', asFile, false)).toBeNull();
  });
});
