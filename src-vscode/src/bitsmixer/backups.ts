/**
 * BitsMixer's backups in VS Code (VSCODE.md, "Backups"; bitsmixer-sources.md 5.4). VS Code asks
 * for a backup about a second after each edit, each time into a new file it names. So:
 *
 * - **The record** is that file: a few bytes of JSON naming the side file and how much of it
 *   counts (`size`), and the working copy's generation (`gen`).
 * - **The side file** (`bitsmixer-<random>.work`, beside the records) mirrors the page's working
 *   copy: the manifest and only what was embedded since the last save (the saved file's entries
 *   stay in the saved file, named by the manifest). A working copy is only appended to, so a later
 *   backup of the same one appends its new bytes: an embedded entry is written once, not at every
 *   backup. A save starts a new working copy, so a new side file.
 * - A side file no record refers to (its backups deleted, or left by a crash) is removed: when its
 *   last backup is deleted, and by a sweep of the folder.
 *
 * No `vscode` import: tested alone with a temp folder.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export const RECORD_KIND = 'bitsmixer-backup';
const SIDE = /^bitsmixer-[0-9a-f]{24}\.work$/;
/** A record is small; anything larger in the folder isn't one */
const RECORD_MAX = 64 * 1024;

export interface BackupRecord {
  kind: typeof RECORD_KIND;
  version: 1;
  /** The side file's name, in the record's folder */
  side: string;
  /** The side file's bytes that count (later backups may have appended more) */
  size: number;
  /** The working copy's generation it mirrors */
  gen: string;
  /**
   * The document it's of and the program that wrote it, until that document was closed: its changes
   * were saved, thrown away or left to VS Code, which names the backup itself then
   */
  open?: { uri: string; pid: number };
}

export function newSideName(): string {
  return `bitsmixer-${crypto.randomBytes(12).toString('hex')}.work`;
}

export function isSideName(name: string): boolean {
  return SIDE.test(name);
}

/**
 * The file on this machine of a backup location VS Code names. VS Code names its backup folder
 * with `file:` or, inside its user data folder, `vscode-userdata:`; the latter is the same disk
 * only when the extension host runs locally. `asFile` gives the location's path with the `file`
 * scheme.
 */
export function localBackupFile(
  scheme: string,
  asFile: () => string,
  remote: boolean
): string | null {
  if (scheme === 'file') return asFile();
  if (scheme === 'vscode-userdata' && !remote) return asFile();
  return null;
}

/** A record's fields checked: the side file is a name in its folder, never a path */
export function parseRecord(text: string): BackupRecord | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (r.kind !== RECORD_KIND || r.version !== 1) return null;
  if (typeof r.side !== 'string' || !isSideName(r.side)) return null;
  if (typeof r.size !== 'number' || !Number.isSafeInteger(r.size) || r.size < 0) return null;
  if (typeof r.gen !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(r.gen)) return null;
  const { uri, pid } = (r.open ?? {}) as Record<string, unknown>;
  const record: BackupRecord = {
    kind: RECORD_KIND,
    version: 1,
    side: r.side,
    size: r.size,
    gen: r.gen,
  };
  if (typeof uri === 'string' && typeof pid === 'number' && Number.isSafeInteger(pid))
    record.open = { uri, pid };
  return record;
}

/** The record in `file` and its side file's path; null when the file isn't a record */
export async function readRecord(
  file: string
): Promise<{ record: BackupRecord; side: string } | null> {
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile() || st.size > RECORD_MAX) return null;
    const record = parseRecord(await fs.promises.readFile(file, 'utf8'));
    return record ? { record, side: path.join(path.dirname(file), record.side) } : null;
  } catch {
    return null;
  }
}

/** Writes a record and flushes it */
export async function writeRecord(file: string, record: BackupRecord): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const fh = await fs.promises.open(file, 'w');
  try {
    await fh.writeFile(JSON.stringify(record));
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/**
 * The document of the record in `file` is closed: only VS Code brings it back now. Written in one
 * piece and before it returns, as the program may be ending
 */
export function closeRecord(file: string): void {
  try {
    const record = parseRecord(fs.readFileSync(file, 'utf8'));
    if (!record?.open) return;
    delete record.open;
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(record));
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    // Gone, or left as it is: it is found again, and a save asks before it replaces a newer file
  }
}

function isRunning(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The newest of a document's backups that can be read: the one VS Code names (`named`), or one in
 * `folder` left by a program that ended before it closed the document. VS Code writes down which
 * backup it holds once a minute and when it closes, so after a crash it names none, or an older one.
 * The others left behind are closed
 */
export async function findRecord(
  folder: string,
  uri: string,
  named: string | null
): Promise<string | null> {
  const names = await fs.promises.readdir(folder).catch((): string[] => []);
  const files = new Set(names.filter(n => !isSideName(n)).map(n => path.join(folder, n)));
  if (named) files.add(named);
  const found: { file: string; time: number }[] = [];
  for (const file of files) {
    const r = await readRecord(file);
    if (!r) continue;
    const { open } = r.record;
    if (file !== named && (open?.uri !== uri || isRunning(open.pid))) continue;
    const side = await fs.promises.stat(r.side).catch(() => null);
    if (!side || side.size < r.record.size) continue;
    found.push({ file, time: (await fs.promises.stat(file)).mtimeMs });
  }
  const [newest, ...older] = found.sort((a, b) => b.time - a.time).map(f => f.file);
  for (const file of older) closeRecord(file);
  return newest ?? null;
}

/**
 * The side files of `folder` that no record there names and no open document uses (`inUse`,
 * full paths), removed; their names
 */
export async function sweepSides(folder: string, inUse: Set<string>): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.promises.readdir(folder);
  } catch {
    return [];
  }
  const named = new Set<string>();
  for (const name of names) {
    if (isSideName(name)) continue;
    const r = await readRecord(path.join(folder, name));
    if (r) named.add(r.record.side);
  }
  const used = new Set([...inUse].map(p => path.basename(p)));
  const removed: string[] = [];
  for (const name of names) {
    if (!isSideName(name) || named.has(name) || used.has(name)) continue;
    await fs.promises.rm(path.join(folder, name), { force: true }).catch(() => undefined);
    removed.push(name);
  }
  return removed;
}
