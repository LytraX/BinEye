/**
 * The engine's documents in memory, for tests: a container is its manifest, with the texts of its
 * entries after it, and which of those aren't what was stored. What an entry is copied from has to
 * be there, as in the engine.
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type {
  BmDocAdd,
  BmDocCompactWatch,
  BmInputValue,
  BmPatchPiece,
} from '@shared/tools/bitsmixer/client/types';
import { secretsCommands } from '@/bitsmixer/features/secrets/block-test-utils';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { bytesToHex, hexToBytes } from '@shared/utils/hex';

/** Which host the page is on, for a test that runs on both */
export const host = { desktop: false };

/**
 * One call of what a document is opened and saved with, the engine's, the host's and the storage's,
 * can fail: the `at`th from `made` on
 */
export const calls = { made: 0, at: 0, seen: (): void => undefined };
export function mayFail(): void {
  calls.seen();
  if (++calls.made === calls.at) throw new Error('this one fails');
}

const ENTRIES = '\u0000';
/** What a file or an entry holds: a character for each byte */
export const heldOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const bytesOf = (held: string) => Buffer.from(held, 'latin1');
const textOfHex = (hex: string) => heldOf(hexToBytes(hex));
export const hexOfText = (text: string) => bytesToHex(new Uint8Array(Buffer.from(text)));

/** A container's manifest, and the texts its entries hold */
export function containerOf(content: string): {
  manifest: string;
  entries: Map<string, string>;
  damaged: Set<string>;
} {
  const [manifest, entries = '[]', damaged = '[]'] = content.split(ENTRIES);
  return {
    manifest,
    entries: new Map(JSON.parse(entries) as [string, string][]),
    damaged: new Set(JSON.parse(damaged) as string[]),
  };
}

export function contentWith(
  manifest: string,
  entries: Map<string, string>,
  damaged = new Set<string>()
): string {
  const parts = [manifest];
  if (entries.size) parts.push(JSON.stringify([...entries]));
  if (damaged.size) parts.push(JSON.stringify([...damaged]));
  return parts.join(ENTRIES);
}

/** Each step of a check of an entry that was answered, and what a step waits for */
export const checking = {
  answered: [] as { entry: string; at: number }[],
  wait: null as Promise<void> | null,
};
/** What a step reads at most, however much it may */
const CHECK_STEP = 2000;

/** What happens while a compaction is half way */
export const compaction: { during: ((watch?: BmDocCompactWatch) => unknown) | null } = {
  during: null,
};

/** What a file has in it that nothing uses, and its size */
export const waste = { bytes: 0, of: 1_000_000 };

interface SaveSpec {
  manifest: string;
  add?: BmDocAdd[];
  drop?: string[];
}

/** The engine's documents over files by their ids: what one holds, and what is written into it */
export function documentsOver(files: {
  read(file: string): string;
  write(file: string, content: string): void;
}) {
  /** Container -> the file it reads */
  const containers = new Map<string, string>();
  const contentOf = (doc: string) => files.read(containers.get(doc) ?? '');
  const infoOf = (entries: Map<string, string>) =>
    [...entries].map(([name, text]) => ({ name, size: text.length, crc: 1, plain: true }));

  function entryOf(doc: string, entry: string): string {
    const text = containers.has(doc) && containerOf(contentOf(doc)).entries.get(entry);
    if (typeof text !== 'string')
      throw new BmError('document', `no entry ${entry} in ${doc}`, { reason: 'entryMissing' });
    return text;
  }

  const isDamaged = (doc: string, entry: string) => containerOf(contentOf(doc)).damaged.has(entry);

  /** What a value's file or entry gives with the edits over it */
  function patched(text: string, patch: readonly BmPatchPiece[] = []): string {
    let bytes = bytesOf(text);
    for (const { at, delete: gone, hex } of [...patch].reverse())
      bytes = Buffer.concat([bytes.subarray(0, at), hexToBytes(hex), bytes.subarray(at + gone)]);
    return heldOf(bytes);
  }
  function read(value: BmInputValue | null | undefined): string | null {
    if (!value) return null;
    if ('hex' in value) return textOfHex(value.hex);
    if ('file' in value) return patched(files.read(value.file), value.patch);
    if ('entry' in value) return patched(entryOf(value.entry.doc, value.entry.name), value.patch);
    throw new Error('a value this engine does not know');
  }

  function saved(from: string, { manifest, add = [], drop = [] }: SaveSpec) {
    const { entries: kept, damaged } = containerOf(from);
    const twice = add.find(({ name }, i) => add.findIndex(one => one.name === name) < i);
    if (twice) throw new BmError('document', twice.name, { reason: 'duplicateName' });
    const entries = new Map(kept);
    const added = new Map(
      add.map(({ name, from }) => [
        name,
        'hex' in from
          ? textOfHex(from.hex)
          : 'text' in from
            ? from.text
            : patched(
                'file' in from ? files.read(from.file) : entryOf(from.doc, from.entry),
                'patch' in from ? from.patch : []
              ),
      ])
    );
    for (const [name, text] of added) entries.set(name, text);
    // An entry is copied with what was stored; an edited one is stored anew
    for (const { name, from } of add)
      if ('entry' in from && !('patch' in from) && isDamaged(from.doc, from.entry))
        damaged.add(name);
    for (const name of drop) {
      entries.delete(name);
      damaged.delete(name);
    }
    return { content: contentWith(manifest, entries, damaged), entries: infoOf(added) };
  }

  return {
    containers,
    /** The text a source's value gives, read as the engine reads it: an error for one it can't */
    readValue: (id: string): string | null => read(useSourceStore.getState().sources[id]?.value),
    client: {
      ...secretsCommands,
      readInputBytes: (value: BmInputValue, at: number, length: number) =>
        Promise.resolve().then(() => {
          // As the engine refuses it (session.cpp)
          if (length > 64 * 1024) throw new BmError('bad-command', 'needs a bounded window');
          return Uint8Array.from(bytesOf(read(value) ?? '').subarray(at, at + length));
        }),
      docOpen: (doc: string, file: string) => {
        const { manifest, entries } = containerOf(files.read(file));
        if (!manifest)
          return Promise.reject(new BmError('document', 'an empty container', { reason: 'empty' }));
        containers.set(doc, file);
        return Promise.resolve({
          manifest,
          entries: infoOf(entries),
          truncated: false,
          fileSize: 1,
        });
      },
      docCreate: (doc: string, file: string) => {
        containers.set(doc, file);
        return Promise.resolve();
      },
      docSave: (doc: string, spec: SaveSpec) => {
        const { content, entries } = saved(contentOf(doc), spec);
        files.write(containers.get(doc) ?? '', content);
        return Promise.resolve({ written: 1, fileSize: 1, entries, dead: 0 });
      },
      docCompact: async (
        from: string,
        into: string,
        file: string,
        spec?: SaveSpec,
        watch?: BmDocCompactWatch
      ) => {
        if (compaction.during) {
          files.write(file, 'half of it');
          watch?.progress?.(1, 2);
          await compaction.during(watch);
          watch?.signal?.throwIfAborted();
        }
        const source = contentOf(from);
        const { content, entries } = spec ? saved(source, spec) : { content: source, entries: [] };
        files.write(file, content);
        containers.set(into, file);
        return { written: 1, fileSize: 1, entries };
      },
      docCheck: async (doc: string, entry: string, step: number, after = { at: 0, crc: 0 }) => {
        await checking.wait;
        const size = entryOf(doc, entry).length;
        const at = Math.min(size, after.at + Math.min(step, CHECK_STEP));
        const damaged = isDamaged(doc, entry);
        checking.answered.push({ entry, at: after.at });
        return { at, crc: at, ...(at === size && { damaged }) };
      },
      docInfo: (doc: string) =>
        Promise.resolve({
          entries: infoOf(containerOf(contentOf(doc)).entries),
          fileSize: waste.of,
          dead: waste.bytes,
        }),
      docClose: (doc: string, _letGo = false) => {
        containers.delete(doc);
        return Promise.resolve();
      },
    },
  };
}

/**
 * The client of an engine whose calls can fail, but for the checks in the background, which nothing
 * waits for. A close that fails has let go all the same
 */
export const failing = (client: Record<string, (...args: never[]) => unknown>) =>
  Object.fromEntries(
    Object.keys(client).map(name => [
      name,
      (...args: never[]) =>
        Promise.resolve().then(() => {
          const isClose = /close/i.test(name);
          if (!isClose && name !== 'docCheck') mayFail();
          // Read at the call: a test may have put a spy there
          const result = client[name](...args);
          if (isClose) mayFail();
          return result;
        }),
    ])
  );
