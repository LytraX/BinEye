/**
 * BitsMixer's files in the extension host, with Node's `fs` (VSCODE.md, "Node in the extension";
 * decision 9 of bitsmixer-sources.md): the document's file, its backups, and its links, read in
 * pieces for the page and written whole. `workspace.fs` reads and writes whole files only, and
 * fails past 2 GiB. Words' code uses none of this.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BmOpened } from '@shared/tools/bitsmixer/vscode/protocol';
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

/** Files opened read-only for the page, by token; each editor has its own */
export class OpenFiles {
  private readonly files = new Map<string, OpenFile>();

  /** Opens a regular file read-only; throws BmHostError `missing`, `locked`, `denied`, `notRegular` */
  async open(p: string): Promise<BmOpened & { path: string }> {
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
      this.files.set(token, f);
      return { token, size: f.size, mtime: f.mtime, path: p };
    } catch (e) {
      await fh.close().catch(() => undefined);
      throw e;
    }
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

  async close(token: string): Promise<void> {
    const f = this.files.get(token);
    this.files.delete(token);
    await f?.fh.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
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

/**
 * Writes `size` bytes into `target` safely: into a temp file in the target's folder, flushed,
 * then renamed over the target, so a crash or a failure leaves the target as it was. `fill`
 * writes the bytes through the `write` it's given, in order. `beforeRename` runs once the temp file
 * is whole and flushed, just before the rename: a library write checks there that it still holds
 * the library's lock (and a test build pauses there); a throw leaves the target as it was.
 */
export async function writeAtomically(
  target: string,
  size: number,
  fill: (write: (offset: number, bytes: Uint8Array) => Promise<void>) => Promise<void>,
  beforeRename?: () => Promise<void>
): Promise<{ size: number; mtime: string; ms: { write: number; flush: number; rename: number } }> {
  const dir = path.dirname(target);
  const temp = path.join(
    dir,
    `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  const t0 = performance.now();
  const fh = await fs.promises.open(temp, 'wx');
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
    const t1 = performance.now();
    await fh.sync();
    await fh.close();
    const t2 = performance.now();
    if (beforeRename) await beforeRename();
    await renameOver(temp, target);
    renamed = true;
    const t3 = performance.now();
    const after = await fs.promises.stat(target);
    return {
      size: after.size,
      mtime: isoTime(after.mtimeMs),
      ms: { write: t1 - t0, flush: t2 - t1, rename: t3 - t2 },
    };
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
