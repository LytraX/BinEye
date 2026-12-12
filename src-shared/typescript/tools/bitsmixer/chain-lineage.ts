/**
 * Each chain version of a document against its source (bitsmixer-chains.md 1.7, 2.1, 2.3, 2.5):
 * where it comes from and which lineage case it is. Pure: the document's versions, the library's
 * entries and this BinEye's built-in chains in, a case per version out.
 *
 * - **The origin** follows from the id: an op-style id is built in; a `ch-` id is the library's
 *   when the library holds that id, else this document's own.
 * - **The source** is the library for the user's chains, and this BinEye's shipped version for a
 *   built-in one.
 * - **The cases** come from the two versions' `history` (newest first, the last 64):
 *   - the same hash: nothing to say;
 *   - the document's hash in the source's history: newer at the source;
 *   - the source's hash in the document's history: changed here (hidden by *Keep it here*);
 *   - neither: both changed.
 *   A user chain the library doesn't hold is "not in the library". A built-in chain whose
 *   document copy has this BinEye's hash in its history was made by a newer BinEye (no mark), unless
 *   it was edited outside BinEye, which is a change here; a built-in chain this BinEye doesn't ship
 *   is computed from the document's copy.
 */
import { canonicalJson, chainLineage } from '../../format/bitsmixer/chains';
import { isBuiltInChainId, type ChainDoc } from '../../format/bitsmixer/schema';
import { versionKey, withoutDocumentFlags } from './chain-edit';

export type ChainOrigin = 'builtIn' | 'library' | 'document';

export type LineageCase =
  /** The source holds this very version */
  | 'same'
  /** The source's version came from this one: *Review update…* */
  | 'newerAtSource'
  /** This version came from the source's: *Push to library*, *Keep it here*, *Revert* */
  | 'changedHere'
  /** Changed here, and the document keeps it so: no mark until the source changes */
  | 'kept'
  /** Neither came from the other: *Review…* */
  | 'bothChanged'
  /** A user chain the library doesn't hold: *Add to library* */
  | 'notInLibrary'
  /** A built-in chain whose copy a newer BinEye made: no mark, the document's copy is used */
  | 'madeByNewer'
  /** A built-in chain this BinEye doesn't ship: the document's copy is used */
  | 'notShipped'
  /** The library holds the id in a file it can't read: nothing to compare with */
  | 'sourceUnreadable'
  /** The library isn't read yet (or can't be): nothing is said */
  | 'unknown';

export interface Lineage {
  origin: ChainOrigin;
  case: LineageCase;
  /** The source's version, when there is one to compare with */
  source: ChainDoc | null;
}

/** What the page knows of the library: each chain it holds, readable or not */
export interface LibrarySide {
  id: string;
  /** The library's version; absent when its file can't be read */
  chain?: ChainDoc;
  /** The chains its file embeds (its nested ones, at the versions it names) */
  uses?: readonly ChainDoc[];
}

export interface LineageSources {
  /** The library's chains by id; null while it isn't read (no case is said for a user chain) */
  library: ReadonlyMap<string, LibrarySide> | null;
  /** This BinEye's built-in chains by id */
  builtIn: ReadonlyMap<string, ChainDoc>;
}

export interface LineageFlags {
  /** The document keeps this version as changed here (`keptHere` on its entry) */
  keptHere?: boolean;
  /** The recorded hash didn't match the content when read: an edit outside BinEye */
  changedOutside?: boolean;
}

/** One version's origin, without its case */
export function chainOrigin(
  id: string,
  library: ReadonlyMap<string, LibrarySide> | null
): ChainOrigin {
  if (isBuiltInChainId(id)) return 'builtIn';
  return library?.has(id) ? 'library' : 'document';
}

/** One version of the document against its source */
export function lineageOf(
  version: Pick<ChainDoc, 'id' | 'hash' | 'history' | 'editedOutside'>,
  sources: LineageSources,
  flags: LineageFlags = {}
): Lineage {
  if (isBuiltInChainId(version.id)) {
    const shipped = sources.builtIn.get(version.id);
    if (!shipped) return { origin: 'builtIn', case: 'notShipped', source: null };
    const relation = chainLineage(version, shipped);
    // A copy with this BinEye's hash in its history: made by a newer BinEye, unless the content
    // was changed outside BinEye and the history only says what it was before
    if (relation === 'changedHere' && !flags.changedOutside && !version.editedOutside)
      return { origin: 'builtIn', case: 'madeByNewer', source: shipped };
    return { origin: 'builtIn', case: caseOf(relation, flags), source: shipped };
  }
  if (!sources.library) return { origin: 'document', case: 'unknown', source: null };
  const held = sources.library.get(version.id);
  if (!held) return { origin: 'document', case: 'notInLibrary', source: null };
  if (!held.chain) return { origin: 'library', case: 'sourceUnreadable', source: null };
  return {
    origin: 'library',
    case: caseOf(chainLineage(version, held.chain), flags),
    source: held.chain,
  };
}

function caseOf(
  relation: ReturnType<typeof chainLineage>,
  flags: LineageFlags
): Exclude<LineageCase, 'notInLibrary' | 'madeByNewer' | 'notShipped' | 'sourceUnreadable'> {
  if (relation === 'changedHere' && flags.keptHere) return 'kept';
  return relation;
}

/**
 * Every version of the document, by `versionKey`: its origin, its case, its source's version.
 * `outside`: the versions read with a hash that didn't match their content
 */
export function documentLineage(
  versions: readonly ChainDoc[],
  sources: LineageSources,
  outside: ReadonlySet<string> = new Set()
): Map<string, Lineage> {
  const out = new Map<string, Lineage>();
  for (const v of versions)
    out.set(
      versionKey(v),
      lineageOf(v, sources, {
        keptHere: keptHereOf(v),
        changedOutside: outside.has(versionKey(v)),
      })
    );
  return out;
}

/** Whether a version's entry says *Keep it here* */
export function keptHereOf(version: object): boolean {
  return (version as { keptHere?: unknown }).keptHere === true;
}

/** Whether the mark of a case has a glyph (the others are lines only, or nothing) */
export function caseHasMark(c: LineageCase): boolean {
  return c === 'newerAtSource' || c === 'changedHere' || c === 'bothChanged';
}

/**
 * What *Add to library* would do with one user chain (2.4): add it, replace the library's
 * ancestor, nothing (the library's is newer, or it's the same hash), or ask (both changed)
 */
export type AddCase = 'add' | 'replace' | 'newerInLibrary' | 'same' | 'bothChanged' | 'unreadable';

export function addCaseOf(
  version: Pick<ChainDoc, 'id' | 'hash' | 'history'>,
  held: LibrarySide | undefined
): AddCase {
  if (!held) return 'add';
  if (!held.chain) return 'unreadable';
  switch (chainLineage(version, held.chain)) {
    case 'same':
      return 'same';
    case 'changedHere':
      return 'replace';
    case 'newerAtSource':
      return 'newerInLibrary';
    default:
      return 'bothChanged';
  }
}

/**
 * Whether two entries of the same version differ only in what the hash leaves out (names, layout,
 * card): *Push to library* then writes the library's presentation, with no new version (8.11).
 * *Keep it here* is the document's alone, never compared
 */
export function presentationDiffers(here: ChainDoc, source: ChainDoc): boolean {
  if (here.hash !== source.hash) return false;
  return canonicalJson(withoutDocumentFlags(here)) !== canonicalJson(withoutDocumentFlags(source));
}
