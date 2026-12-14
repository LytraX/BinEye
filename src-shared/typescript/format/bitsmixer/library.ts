/**
 * BitsMixer's chain library on disk (bitsmixer-chains.md 2.6): one file per chain,
 * `<library>/chains/<chain id>.json`, and the chains removed from it,
 * `<library>/removed/<chain id>.<time>.json`, kept 30 days for *Restore*.
 *
 * A file is `{ "tool": "bitsmixer-library", "version": 1, "revision", "chain", "uses" }`: the
 * chain's definition with its card, and the definitions of every chain it uses (built-in ones too),
 * so a file reads on its own as a document's `chains` would. `revision` is a token made afresh at
 * each write (`r-` and 32 random hex digits), never a counter: a write names the token it read,
 * and the host refuses it when the file has another one. A chain removed and added again, or a
 * library written from another machine, never brings an old token back, so a write from a stale
 * read can't pass by chance.
 *
 * Two levels of reading:
 * - `libraryHeader`: the fields a host checks under its lock (the tool, the version, the revision,
 *   the chain's id). Cheap, so every host (the desktop's C++ too) can do it before a write.
 * - `readLibraryFile`: the whole file through the definitions' own checks (`readChains`). A file
 *   that fails either is listed as unreadable with its words, and never overwritten.
 *
 * Plain TypeScript and zod/mini: no app imports, so the hosts and the tests share it.
 */
import { withoutPrototypes } from '../common/own-fields';
import { array, looseObject, number, string, unknown as zUnknown } from 'zod/mini';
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
  version: number(),
  revision: zUnknown(),
  chain: zUnknown(),
  uses: array(zUnknown()),
});

export interface LibraryFile {
  tool: typeof LIBRARY_TOOL;
  version: typeof LIBRARY_VERSION;
  /** The token of the write that made this file (`newRevision()`) */
  revision: string;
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

const REVISION = /^r-[0-9a-f]{32}$/;

/** A revision token: `r-` and 32 lowercase hex digits */
export function isRevision(v: unknown): v is string {
  return typeof v === 'string' && REVISION.test(v);
}

/** A new revision token, from the platform's random source (the page's and Node's `crypto`) */
export function newRevision(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return `r-${Array.from(b, x => x.toString(16).padStart(2, '0')).join('')}`;
}

function objectOf(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

export type LibraryHeader =
  | { ok: true; revision: string; id: string }
  | { ok: false; reason: LibraryNotice; revision?: string };

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * A library file's bytes as its text: UTF-8 (RFC 8259 8.1), read strictly. Bytes that aren't UTF-8
 * (a lone continuation byte, an overlong form, a surrogate) read as the empty text, which no check
 * accepts; the desktop's host reads them the same way. A byte order mark stays a character, so the
 * JSON check refuses it, as it refuses one in a text.
 */
export function libraryTextOf(bytes: Uint8Array): string {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return '';
  }
}

/**
 * The fields a host checks before a write, in this order (the desktop's `library::header` has the
 * same rules, and both run `library-cases.json`):
 * 1. the whole text is one JSON value (only whitespace after it);
 * 2. an object whose `tool` is "bitsmixer-library";
 * 3. `version` is a number equal to 1 (`1.0` too: JSON has one kind of number);
 * 4. `uses` is an array;
 * 5. `revision` is a token (`r-` and 32 lowercase hex digits);
 * 6. `chain.id` is a chain id (a user's `ch-` id or an op-style one).
 * The definition itself isn't read here.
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
  if (!parsed.success || parsed.data.version !== LIBRARY_VERSION || !objectOf(parsed.data.chain))
    return {
      ok: false,
      reason: fileNotice('schema', {
        detail: !parsed.success
          ? issueText(parsed.error.issues)
          : parsed.data.version !== LIBRARY_VERSION
            ? 'version: expected 1'
            : 'chain: expected an object',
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
      revision: string;
      id: string;
      chain: ChainDoc;
      uses: ChainDoc[];
      /** The chain's hash didn't match its definition: the reader's notice, the hash corrected */
      changedOutside?: ChainNotice;
    }
  | { ok: false; reason: LibraryNotice; revision?: string; id?: string };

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
  const o = withoutPrototypes(JSON.parse(text) as { chain: unknown; uses: unknown[] });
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

/** A file's text: `revision` is this write's own token (`newRevision()`) */
export function libraryFileText(file: {
  revision: string;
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

function daysIn(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * The moment a stamp names; null when it isn't one. The rule (the desktop's `library::stampTime`
 * is the same, and both run `library-cases.json`): `YYYYMMDDTHHMMSSmmmZ`, a year from 1970 to 9999,
 * a real day of that month, hours below 24, minutes and seconds below 60.
 */
export function stampTime(stamp: string): number | null {
  const m = STAMP.exec(stamp);
  if (!m) return null;
  const [y, mo, d, h, mi, s, ms] = m.slice(1).map(Number);
  if (y < 1970 || mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || h > 23 || mi > 59 || s > 59)
    return null;
  return Date.UTC(y, mo - 1, d, h, mi, s, ms);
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
