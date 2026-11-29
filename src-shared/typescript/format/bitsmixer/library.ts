/**
 * BitsMixer's chain library on disk (bitsmixer-chains.md 2.6): one file per chain,
 * `<library>/chains/<chain id>.json`, and the chains removed from it,
 * `<library>/removed/<chain id>.<time>.json`, kept 30 days for *Restore*.
 *
 * A file is `{ "tool": "bitsmixer-library", "version": 1, "revision", "chain", "uses" }`: the
 * chain's definition with its card, and the definitions of every chain it uses (built-in ones too),
 * so a file reads on its own as a document's `chains` would. `revision` counts the file's writes;
 * a write names the revision it read, and the host refuses it when the file has another one.
 *
 * Two levels of reading:
 * - `libraryHeader`: the fields a host checks under its lock (the tool, the version, the revision,
 *   the chain's id). Cheap, so every host (the desktop's C++ too) can do it before a write.
 * - `readLibraryFile`: the whole file through the definitions' own checks (`readChains`). A file
 *   that fails either is listed as unreadable with its words, and never overwritten.
 *
 * Plain TypeScript and zod/mini: no app imports, so the hosts and the tests share it.
 */
import { array, int, looseObject, number, string, unknown as zUnknown } from 'zod/mini';
import { issueText, readChains, type ChainNotice } from './chains';
import { ChainIdSchema, isBuiltInChainId, type ChainDoc } from './schema';

export const LIBRARY_TOOL = 'bitsmixer-library';
export const LIBRARY_VERSION = 1;
/** A removed chain is deleted this long after it was removed, at the next library open */
export const LIBRARY_REMOVED_MS = 30 * 24 * 60 * 60 * 1000;
export const LIBRARY_CHAINS_DIR = 'chains';
export const LIBRARY_REMOVED_DIR = 'removed';

const LIBRARY_ID = /^ch-[0-9a-f]{32}$/;

/** A chain the library can hold: a user's chain (`ch-` and 32 hex digits). Built-in chains never
 * are library entries; they travel in `uses` */
export function isLibraryChainId(id: string): boolean {
  return LIBRARY_ID.test(id) && ChainIdSchema.safeParse(id).success && !isBuiltInChainId(id);
}

/** A chain's file in `chains/` */
export function libraryFileName(id: string): string {
  return `${id}.json`;
}

/** The chain id a name in `chains/` stands for; null for anything else (a temp file, a stray) */
export function libraryIdOfName(name: string): string | null {
  if (!name.endsWith('.json')) return null;
  const id = name.slice(0, -'.json'.length);
  return isLibraryChainId(id) ? id : null;
}

const LibraryFileSchema = looseObject({
  tool: string(),
  version: number().check(int()),
  revision: zUnknown(),
  chain: zUnknown(),
  uses: array(zUnknown()),
});

export interface LibraryFile {
  tool: typeof LIBRARY_TOOL;
  version: typeof LIBRARY_VERSION;
  /** 1 for a file's first write, one more at each write after */
  revision: number;
  chain: ChainDoc;
  uses: ChainDoc[];
}

export type LibraryFileCode =
  | 'json'
  | 'tool'
  | 'newerVersion'
  | 'schema'
  | 'revision'
  | 'id'
  | 'builtIn'
  | 'chain';

/** Why a library file can't be used: i18n keys under `tools.bitsmixer.library.file`, or the
 * definition's own notice (`tools.bitsmixer.document.chain.*`) when the chain fails its checks */
export type LibraryNotice =
  | {
      key: `tools.bitsmixer.library.file.${Exclude<LibraryFileCode, 'chain'>}`;
      values: Record<string, string | number>;
    }
  | ChainNotice;

function fileNotice(
  code: Exclude<LibraryFileCode, 'chain'>,
  values: Record<string, string | number> = {}
): LibraryNotice {
  return { key: `tools.bitsmixer.library.file.${code}`, values };
}

function isRevision(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

function objectOf(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

export type LibraryHeader =
  | { ok: true; revision: number; id: string }
  | { ok: false; reason: LibraryNotice; revision?: number };

/**
 * The fields a host checks before a write: the file is this tool's, of a version this build
 * writes, with a revision and its chain's id. The definition itself isn't read here.
 */
export function libraryHeader(text: string): LibraryHeader {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, reason: fileNotice('json', { detail: (error as Error).message }) };
  }
  const o = objectOf(value);
  if (!o || o.tool !== LIBRARY_TOOL) return { ok: false, reason: fileNotice('tool') };
  const revision = isRevision(o.revision) ? o.revision : undefined;
  const at = revision === undefined ? {} : { revision };
  if (typeof o.version === 'number' && o.version > LIBRARY_VERSION)
    return { ok: false, reason: fileNotice('newerVersion', { version: o.version }), ...at };
  const parsed = LibraryFileSchema.safeParse(o);
  if (!parsed.success || parsed.data.version !== LIBRARY_VERSION)
    return {
      ok: false,
      reason: fileNotice('schema', {
        detail: parsed.success ? 'version: expected 1' : issueText(parsed.error.issues),
      }),
      ...at,
    };
  if (revision === undefined) return { ok: false, reason: fileNotice('revision') };
  const id = objectOf(parsed.data.chain)?.id;
  if (typeof id !== 'string' || !ChainIdSchema.safeParse(id).success)
    return { ok: false, reason: fileNotice('id', { id: String(id) }), revision };
  return { ok: true, revision, id };
}

export type LibraryRead =
  | {
      ok: true;
      revision: number;
      id: string;
      chain: ChainDoc;
      uses: ChainDoc[];
      /** The chain's hash didn't match its definition: the reader's notice, the hash corrected */
      changedOutside?: ChainNotice;
    }
  | { ok: false; reason: LibraryNotice; revision?: number; id?: string };

/**
 * A library file read whole: its header, then the chain and its `uses` through the definitions'
 * checks (`readChains`, the same as a document's `chains`). `id` is the name the file has: a file
 * whose chain has another id is unreadable, as is one holding a built-in chain.
 */
export function readLibraryFile(text: string, id?: string): LibraryRead {
  const header = libraryHeader(text);
  if (!header.ok) return header;
  const { revision } = header;
  if (id !== undefined && header.id !== id)
    return { ok: false, reason: fileNotice('id', { id: header.id }), revision, id };
  if (isBuiltInChainId(header.id))
    return { ok: false, reason: fileNotice('builtIn', { id: header.id }), revision, id: header.id };
  const o = JSON.parse(text) as { chain: unknown; uses: unknown[] };
  const read = readChains([o.chain, ...o.uses]);
  const [first, ...rest] = read.entries;
  if (!('definition' in first)) return { ok: false, reason: first.reason, revision, id: header.id };
  const uses = rest.flatMap(entry => ('definition' in entry ? [entry.definition] : []));
  return {
    ok: true,
    revision,
    id: header.id,
    chain: first.definition,
    uses,
    ...(first.changedOutside ? { changedOutside: first.changedOutside } : {}),
  };
}

/** A file's text: `revision` is the one this write makes (the one read, plus 1; 1 for a new file) */
export function libraryFileText(file: {
  revision: number;
  chain: ChainDoc;
  uses: readonly ChainDoc[];
}): string {
  const out: LibraryFile = {
    tool: LIBRARY_TOOL,
    version: LIBRARY_VERSION,
    revision: file.revision,
    chain: file.chain,
    uses: [...file.uses],
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

// ---- Removed ---------------------------------------------------------------------------------

const STAMP = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/;

/** A moment as a removed file's time: `20261129T124651123Z` (UTC, no colons: Windows names) */
export function removedStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}` +
    `${p(d.getUTCMilliseconds(), 3)}Z`
  );
}

/** The moment a stamp names; null when it isn't one */
export function stampTime(stamp: string): number | null {
  const m = STAMP.exec(stamp);
  if (!m) return null;
  const [y, mo, d, h, mi, s, ms] = m.slice(1).map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  return removedStamp(t) === stamp ? t : null;
}

/** A removed chain's file in `removed/` */
export function removedName(id: string, stamp: string): string {
  return `${id}.${stamp}.json`;
}

/** A name in `removed/`: its chain's id and when it was removed; null for anything else */
export function parseRemovedName(name: string): { id: string; stamp: string; time: number } | null {
  const m = /^(.+)\.([^.]+)\.json$/.exec(name);
  if (!m || !isLibraryChainId(m[1])) return null;
  const time = stampTime(m[2]);
  return time === null ? null : { id: m[1], stamp: m[2], time };
}

/** A removed chain past its 30 days, at `now` */
export function isRemovedExpired(time: number, now: number): boolean {
  return now - time >= LIBRARY_REMOVED_MS;
}
