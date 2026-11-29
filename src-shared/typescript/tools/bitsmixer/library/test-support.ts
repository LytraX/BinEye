/**
 * The library's tests' own: a chain (a text pass-through with a given number and name, its hash
 * computed), a library file's text for it, and a folder and a lock in memory. Only tests import
 * this.
 */
import { hashChain } from '../../../format/bitsmixer/chains';
import { libraryFileText } from '../../../format/bitsmixer/library';
import type { ChainDoc } from '../../../format/bitsmixer/schema';
import type { LibraryDir, LibraryFolder, LibraryLock } from './store';

export const testChainId = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;

/** A pass-through chain; `variant` changes its default (so its hash) */
export function testChain(n: number, name = `Chain ${n}`, variant = 'abc'): ChainDoc {
  const chain: ChainDoc = {
    id: testChainId(n),
    defVersion: 1,
    hash: `sha256:${'0'.repeat(64)}`,
    history: [],
    card: { name },
    inputs: [{ port: 'i1', node: 'in1' }],
    outputs: [{ port: 'o1', node: 'out1' }],
    params: [],
    pair: null,
    sources: [],
    sheet: {
      nodes: [
        {
          id: 'in1',
          type: 'chainInput',
          x: 0,
          y: 0,
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'text',
          default: { form: 'text', value: variant },
        },
        {
          id: 'out1',
          type: 'chainOutput',
          x: 240,
          y: 0,
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'text',
        },
      ],
      edges: [{ from: { node: 'in1', port: 'out' }, to: { node: 'out1', port: 'in' } }],
    },
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as ChainDoc;
  return { ...chain, hash: hashChain(chain) };
}

/** A revision token the tests can name: `r-` and `k` in 32 hex digits */
export const rev = (k: number) => `r-${k.toString(16).padStart(32, '0')}`;

/** A library file's text for chain `n` with revision token `rev(k)` */
export function testFileText(n: number, k: number, variant?: string): string {
  return libraryFileText({ revision: rev(k), chain: testChain(n, undefined, variant), uses: [] });
}

/**
 * A library folder in memory: a write is atomic (the text is replaced at once), and `pause`, when
 * set, holds each write until it's released (two writers meet there)
 */
export function memoryFolder(): LibraryFolder & {
  files: Map<string, string>;
  pause: (() => Promise<void>) | null;
} {
  const files = new Map<string, string>();
  const key = (dir: LibraryDir, name: string) => `${dir}/${name}`;
  const folder = {
    files,
    pause: null as (() => Promise<void>) | null,
    read(dir: LibraryDir, name: string) {
      return Promise.resolve(files.get(key(dir, name)) ?? null);
    },
    async write(dir: LibraryDir, name: string, text: string, commit?: () => Promise<void>) {
      if (folder.pause) await folder.pause();
      if (commit) await commit();
      files.set(key(dir, name), text);
    },
    list(dir: LibraryDir) {
      return Promise.resolve(
        [...files.keys()].filter(k => k.startsWith(`${dir}/`)).map(k => k.slice(dir.length + 1))
      );
    },
    remove(dir: LibraryDir, name: string) {
      files.delete(key(dir, name));
      return Promise.resolve();
    },
    async move(
      from: LibraryDir,
      fromName: string,
      to: LibraryDir,
      toName: string,
      commit?: () => Promise<void>
    ) {
      if (commit) await commit();
      const text = files.get(key(from, fromName));
      if (text === undefined) throw new Error(`${fromName} is gone`);
      if (files.has(key(to, toName))) throw new Error(`${toName} is there`);
      files.set(key(to, toName), text);
      files.delete(key(from, fromName));
    },
    isTemp: (name: string) => name.endsWith('.tmp'),
  };
  return folder;
}

/**
 * A lock shared by every store given it: one holder at a time, the others queued. `lost` makes
 * `stillHeld` say no (a lock taken over while its holder stalled)
 */
export function memoryLock(): LibraryLock & { holders: number; most: number; lost: boolean } {
  let tail: Promise<unknown> = Promise.resolve();
  const lock = (<T>(fn: (stillHeld: () => Promise<boolean>) => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      lock.holders++;
      lock.most = Math.max(lock.most, lock.holders);
      try {
        return await fn(() => Promise.resolve(!lock.lost));
      } finally {
        lock.holders--;
      }
    });
    tail = run.catch(() => undefined);
    return run;
  }) as LibraryLock & { holders: number; most: number; lost: boolean };
  lock.holders = 0;
  lock.most = 0;
  lock.lost = false;
  return lock;
}
