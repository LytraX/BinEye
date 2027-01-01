/**
 * BitsMixer's files in the extension host, with Node's `fs` (VSCODE.md, "Node in the extension";
 * decision 9 of bitsmixer-sources.md): the document's file, its backups, and its links, read in
 * pieces for the page and written whole. `workspace.fs` reads and writes whole files only, and
 * fails past 2 GiB. Words' code uses only the write, for a file on this computer.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BmFileStamp, BmOpened } from '@shared/tools/bitsmixer/vscode/protocol';
import { fileMark, isOtherFile } from '@shared/utils/file-mark';
import { BmHostError } from './channel';

export function isoTime(ms: number): string {
  return new Date(Math.floor(ms)).toISOString();
}

/** A failed open in the desktop's words (EngineHost.cpp): locked, denied, missing, not a file */
export function openFailure(e: unknown): 'locked' | 'denied' | 'missing' | 'virus' {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
  if (code === 'EBUSY') return 'locked'; // Windows: a sharing violation (error 32, 33)
  // Windows' ERROR_VIRUS_INFECTED (225) has no errno of its own: libuv calls it UNKNOWN
  if (code === 'UNKNOWN' && /225|virus/i.test(String((e as Error).message))) return 'virus';
  return 'denied';
}

interface OpenFile {
  fh: fs.promises.FileHandle;
  size: number;
  mtime: string;
  path: string;
}

interface Identity {
  dev: bigint;
  ino: bigint;
}

async function fileIdentity(p: string): Promise<Identity | null> {
  return fs.promises.stat(p, { bigint: true }).catch(() => null);
}

function identityMatches(a: Identity | null, b: Identity | null): boolean {
  return !!a && !!b && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

async function pathKey(p: string) {
  const resolved = await fs.promises.realpath(p).catch(() => path.resolve(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function assertSaveDestinationAvailable(
  target: string,
  documents: Iterable<{ file: string | null; editor: { files: OpenFiles } | null }>
): Promise<void> {
  const [key, identity] = await Promise.all([pathKey(target), fileIdentity(target)]);
  for (const doc of documents) {
    if (
      (await doc.editor?.files.reads(key, identity)) ||
      (doc.file &&
        ((await pathKey(doc.file)) === key ||
          identityMatches(identity, await fileIdentity(doc.file))))
    )
      throw new BmHostError('being-read', 'this file is being read by the sheet');
  }
}

/** Files opened read-only for the page, by token; each editor has its own */
export class OpenFiles {
  private readonly files = new Map<string, OpenFile>();
  // A token's identity survives transport so Undo can put its source back into use.
  private readonly sources = new Map<string, { key: string; identity: Identity }>();
  private live = new Set<string>();

  /** Opens a regular file read-only; throws BmHostError `missing`, `locked`, `denied`, `notRegular` */
  async open(p: string, source = false): Promise<BmOpened & { path: string }> {
    let fh: fs.promises.FileHandle;
    try {
      fh = await fs.promises.open(p, 'r');
    } catch (e) {
      throw new BmHostError(openFailure(e), (e as Error).message);
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) throw new BmHostError('notRegular', 'not a regular file');
      const token = crypto.randomBytes(12).toString('hex');
      const f = { fh, size: st.size, mtime: isoTime(st.mtimeMs), path: p };
      if (source)
        this.sources.set(token, {
          key: await pathKey(p),
          identity: await fh.stat({ bigint: true }),
        });
      this.files.set(token, f);
      return { token, size: f.size, mtime: f.mtime, path: p };
    } catch (e) {
      await fh.close().catch(() => undefined);
      throw e;
    }
  }

  async reads(key: string, identity: Identity | null): Promise<boolean> {
    for (const token of this.live) {
      const source = this.sources.get(token);
      if (source && (source.key === key || identityMatches(source.identity, identity))) return true;
    }
    for (const { path: name, fh } of this.files.values()) {
      if (
        (await pathKey(name)) === key ||
        identityMatches(await fh.stat({ bigint: true }).catch(() => null), identity)
      )
        return true;
    }
    return false;
  }

  setLiveSources(tokens: string[]): void {
    this.live = new Set(tokens);
  }

  async read(token: string, offset: number, length: number): Promise<Uint8Array> {
    const f = this.files.get(token);
    if (!f) throw new BmHostError('bad-token', 'no such file');
    const n = Math.max(0, Math.min(length, f.size - offset));
    const bytes = new Uint8Array(n);
    let done = 0;
    while (done < n) {
      const { bytesRead } = await f.fh.read(bytes, done, n - done, offset + done);
      if (bytesRead === 0) break;
      done += bytesRead;
    }
    return done === n ? bytes : bytes.subarray(0, done);
  }

  /** The file's mark (file-mark.ts), as it is open; `was` while its size and time are still those */
  async mark(token: string, was: string | null = null): Promise<string> {
    const f = this.files.get(token);
    if (!f) throw new BmHostError('bad-token', 'no such file');
    const read = (at: number, length: number) => this.read(token, at, length);
    return fileMark({ size: f.size, time: f.mtime, read }, was);
  }

  async close(token: string): Promise<void> {
    const f = this.files.get(token);
    this.files.delete(token);
    await f?.fh.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    this.live.clear();
    this.sources.clear();
    await Promise.all([...this.files.keys()].map(t => this.close(t)));
  }
}

/** A file's size and time now; null when it isn't there */
export async function statFile(p: string): Promise<{ size: number; mtime: string } | null> {
  try {
    const st = await fs.promises.stat(p);
    return st.isFile() ? { size: st.size, mtime: isoTime(st.mtimeMs) } : null;
  } catch {
    return null;
  }
}

/** A file's mark now (file-mark.ts), `was` while its size and time are still those; null for no file */
export async function markFile(p: string, was: string | null = null): Promise<string | null> {
  const files = new OpenFiles();
  try {
    return await files.mark((await files.open(p)).token, was);
  } catch (e) {
    if (e instanceof BmHostError && e.code === 'missing') return null;
    throw e;
  } finally {
    await files.closeAll();
  }
}

/** Whether a file is another version than it was; a stamp without a mark knows its time alone */
export async function isOtherVersion(p: string, was: BmFileStamp): Promise<boolean> {
  const now = await statFile(p);
  if (!now || (now.size === was.size && (!now.size || now.mtime === was.mtime))) return false;
  return !was.mark || isOtherFile(was.mark, await markFile(p, was.mark));
}

const denied = (e: unknown) =>
  ['EACCES', 'EPERM', 'EROFS'].includes((e as NodeJS.ErrnoException).code ?? '');

/** A write's error, with a full disk said as such */
const said = (e: unknown) =>
  ['ENOSPC', 'EDQUOT'].includes((e as NodeJS.ErrnoException).code ?? '')
    ? new BmHostError('disk-full', 'The disk is full')
    : e;

/**
 * Writes `size` bytes into `target` safely: into a temp file in the target's folder, flushed,
 * then renamed over the target, so a crash or a failure leaves the target as it was. `fill`
 * writes the bytes through the `write` it's given, in order. `beforeRename` runs once the temp file
 * is whole and flushed, just before the rename: a library write checks there that it still holds
 * the library's lock (and a test build pauses there); a throw leaves the target as it was. A link
 * stays one, and a file that is there keeps its permissions.
 */
export async function writeAtomically(
  to: string,
  size: number,
  fill: (write: (offset: number, bytes: Uint8Array) => Promise<void>) => Promise<void>,
  beforeRename?: () => Promise<void>
): Promise<{ size: number; mtime: string; ms: { write: number; flush: number; rename: number } }> {
  const target = await fs.promises.realpath(to).catch(() => to);
  const mode = (await fs.promises.stat(target).catch(() => null))?.mode;
  const dir = path.dirname(target);
  const temp = path.join(
    dir,
    `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const t0 = performance.now();
  const fh = await fs.promises.open(temp, 'wx', mode).catch((e: unknown) => {
    throw denied(e) ? new BmHostError('folder-read-only', 'This folder is read-only') : said(e);
  });
  let renamed = false;
  try {
    await fill(async (offset, bytes) => {
      let done = 0;
      while (done < bytes.byteLength) {
        const { bytesWritten } = await fh.write(
          bytes,
          done,
          bytes.byteLength - done,
          offset + done
        );
        done += bytesWritten;
      }
    });
    const st = await fh.stat();
    if (st.size !== size) throw new BmHostError('short', `wrote ${st.size} of ${size} bytes`);
    // Windows has only the read-only flag here, which a rename over a file refuses. A network folder
    // may have no modes to set
    if (mode !== undefined && process.platform !== 'win32')
      await fh.chmod(mode).catch((e: unknown) => {
        const { code = '' } = e as NodeJS.ErrnoException;
        if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM'].includes(code)) throw e;
      });
    const t1 = performance.now();
    await fh.sync();
    await fh.close();
    const t2 = performance.now();
    if (beforeRename) await beforeRename();
    await renameOver(temp, target).catch(async (e: unknown) => {
      const readOnly =
        denied(e) &&
        (await fs.promises.access(target, fs.constants.W_OK).then(
          () => false,
          (why: unknown) => denied(why)
        ));
      throw readOnly ? new BmHostError('file-read-only', 'This file is read-only') : e;
    });
    renamed = true;
    const t3 = performance.now();
    const after = await fs.promises.stat(target);
    return {
      size: after.size,
      mtime: isoTime(after.mtimeMs),
      ms: { write: t1 - t0, flush: t2 - t1, rename: t3 - t2 },
    };
  } catch (e) {
    throw said(e);
  } finally {
    await fh.close().catch(() => undefined);
    if (!renamed) await fs.promises.rm(temp, { force: true }).catch(() => undefined);
  }
}

/**
 * Renames over a file; on Windows a target another program has open without sharing deletes is
 * a sharing violation for a moment (an antivirus scanning the old file, an indexer), so it's tried
 * again a few times
 */
export async function renameOver(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
      await new Promise(r => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

/**
 * Writes bytes into a backup file that already holds the first `from` bytes (an earlier backup
 * of the same working copy: VSCODE.md, "Backups"), then cuts it at `size` and flushes it. From 0,
 * the file is written new.
 */
export async function writeBackup(
  file: string,
  from: number,
  size: number,
  fill: (write: (offset: number, bytes: Uint8Array) => Promise<void>) => Promise<void>
): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const fh = await fs.promises.open(file, from === 0 ? 'w' : 'r+');
  try {
    await fill(async (offset, bytes) => {
      let done = 0;
      while (done < bytes.byteLength) {
        const { bytesWritten } = await fh.write(
          bytes,
          done,
          bytes.byteLength - done,
          offset + done
        );
        done += bytesWritten;
      }
    });
    await fh.truncate(size);
    await fh.sync();
  } finally {
    await fh.close();
  }
}
