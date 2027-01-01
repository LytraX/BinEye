/**
 * Reads the `.env` file a document takes its secrets from (HOST.md, "The `.env` file"), with the
 * answers of the desktop's `secretsRead`. The page reads what is in it.
 */
import { constants, type BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const MOST_BYTES = 1 << 20;
const TRIES = 4;
const TRY_AGAIN_MS = 40;

function problemOf(error: unknown): 'gone' | 'locked' | 'denied' {
  const { code } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'gone';
  return code === 'EBUSY' ? 'locked' : 'denied';
}

const stampOf = ({ dev, ino, size, mtimeNs }: BigIntStats) => [dev, ino, size, mtimeNs].join('-');

async function readOnce(file: string, known: string | undefined) {
  // A pipe would hold the opening until something writes to it
  if (!(await fs.stat(file)).isFile()) return { state: 'notFile' };
  const handle = await fs.open(file, constants.O_RDONLY);
  try {
    const stats = await handle.stat({ bigint: true });
    const stamp = stampOf(stats);
    if (stamp === known) return { state: 'same' };
    if (stats.size > MOST_BYTES) return { state: 'tooLarge' };
    const data = (await handle.readFile()).toString('base64');
    return { state: 'ready', stamp, data };
  } finally {
    await handle.close();
  }
}

/** An editor puts a new file in the old one's place, or holds it for a moment: it's tried again */
export async function readSecretsFile(
  file: string,
  known?: string
): Promise<Record<string, unknown>> {
  const which = { path: file, name: path.basename(file) };
  for (let attempt = 1; ; attempt++) {
    try {
      return { ...which, ...(await readOnce(file, known)) };
    } catch (error) {
      const state = problemOf(error);
      if (attempt === TRIES || state === 'denied') return { ...which, state };
    }
    await wait(TRY_AGAIN_MS);
  }
}
