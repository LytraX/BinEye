/** @jest-environment node */
import { CHAIN_HISTORY_LIMIT, type ChainDoc } from '../../format/bitsmixer/schema';
import {
  addCaseOf,
  caseHasMark,
  chainOrigin,
  documentLineage,
  keptHereOf,
  lineageOf,
  presentationDiffers,
  type LibrarySide,
  type LineageCase,
  type LineageSources,
} from './chain-lineage';
import { versionKey } from './chain-edit';

const USER = `ch-${'a'.repeat(32)}`;
const BUILT_IN = 'encode.fixture.reverse-hex';
const h = (n: number) => `sha256:${n.toString(16).padStart(64, '0')}`;

/** A version by its hash and history only: the lineage reads nothing else */
const version = (id: string, hash: number, history: readonly number[], extra = {}): ChainDoc =>
  ({ id, hash: h(hash), history: history.map(h), ...extra }) as unknown as ChainDoc;

/** Histories of length 0, 1 and 64, each ending at the given ancestors */
function histories(ancestors: readonly number[]): number[][] {
  const fill = (n: number) => Array.from({ length: n }, (_, k) => 9000 + k);
  return [
    [...ancestors].slice(0, 0),
    [...ancestors, ...fill(1)].slice(0, 1),
    [...ancestors, ...fill(CHAIN_HISTORY_LIMIT)].slice(0, CHAIN_HISTORY_LIMIT),
  ];
}

const sources = (
  library: Record<string, LibrarySide> | null,
  builtIn: Record<string, ChainDoc> = {}
): LineageSources => ({
  library: library ? new Map(Object.entries(library)) : null,
  builtIn: new Map(Object.entries(builtIn)),
});

describe('the lineage of a user chain against the library', () => {
  // [what, the document's hash and history's first ancestors, the library's, the case]
  const table: [string, number, number[], number, number[], LineageCase][] = [
    ['the same version', 1, [], 1, [], 'same'],
    ['newer in the library', 1, [], 2, [1], 'newerAtSource'],
    ['changed here', 2, [1], 1, [], 'changedHere'],
    ['both changed, from a shared base', 3, [1], 2, [1], 'bothChanged'],
    ['both changed, nothing shared', 3, [], 2, [], 'bothChanged'],
  ];
  it.each(table)('%s', (_what, here, hereAnc, lib, libAnc, expected) => {
    for (const hereHistory of histories(hereAnc))
      for (const libHistory of histories(libAnc)) {
        // A history of length 0 can't hold the ancestor a case needs: that pair isn't the case
        const holds =
          (hereAnc.length === 0 || hereHistory.length > 0) &&
          (libAnc.length === 0 || libHistory.length > 0);
        if (!holds) continue;
        const doc = version(USER, here, hereHistory);
        const library = { [USER]: { id: USER, chain: version(USER, lib, libHistory) } };
        const l = lineageOf(doc, sources(library));
        expect(l.case).toBe(expected);
        expect(l.origin).toBe('library');
        expect(l.source?.hash).toBe(h(lib));
      }
  });

  it('a source hash past the 64 kept is both changed: the history holds the newest 64', () => {
    const long = Array.from({ length: CHAIN_HISTORY_LIMIT }, (_, k) => 100 + k);
    const doc = version(USER, 5, long);
    const library = { [USER]: { id: USER, chain: version(USER, 99, []) } };
    expect(lineageOf(doc, sources(library)).case).toBe('bothChanged');
    // The 64th is still held
    const at64 = { [USER]: { id: USER, chain: version(USER, 100 + 63, []) } };
    expect(lineageOf(doc, sources(at64)).case).toBe('changedHere');
  });

  it('kept here hides only changed here', () => {
    const library = { [USER]: { id: USER, chain: version(USER, 1, []) } };
    const kept = (hash: number, history: number[]) =>
      lineageOf(version(USER, hash, history), sources(library), { keptHere: true }).case;
    expect(kept(2, [1])).toBe('kept');
    // A later change at the source: both changed shows
    const later = { [USER]: { id: USER, chain: version(USER, 3, [1]) } };
    expect(lineageOf(version(USER, 2, [1]), sources(later), { keptHere: true }).case).toBe(
      'bothChanged'
    );
    expect(kept(1, [])).toBe('same');
  });

  it('not in the library, an unreadable file, a library not read yet', () => {
    const doc = version(USER, 1, []);
    expect(lineageOf(doc, sources({}))).toEqual({
      origin: 'document',
      case: 'notInLibrary',
      source: null,
    });
    expect(lineageOf(doc, sources({ [USER]: { id: USER } }))).toEqual({
      origin: 'library',
      case: 'sourceUnreadable',
      source: null,
    });
    expect(lineageOf(doc, sources(null)).case).toBe('unknown');
  });
});

describe('the lineage of a built-in chain against this BinEye', () => {
  const table: [string, number, number[], number, number[], LineageCase][] = [
    ['the same version', 1, [], 1, [], 'same'],
    ['made with an older BinEye: newer in BinEye', 1, [], 2, [1], 'newerAtSource'],
    ['made by a newer BinEye: no mark', 2, [1], 1, [], 'madeByNewer'],
    ['both changed', 3, [1], 2, [1], 'bothChanged'],
  ];
  it.each(table)('%s', (_what, here, hereAnc, shipped, shippedAnc, expected) => {
    for (const hereHistory of histories(hereAnc))
      for (const shippedHistory of histories(shippedAnc)) {
        const holds =
          (hereAnc.length === 0 || hereHistory.length > 0) &&
          (shippedAnc.length === 0 || shippedHistory.length > 0);
        if (!holds) continue;
        const l = lineageOf(
          version(BUILT_IN, here, hereHistory),
          // The library has nothing to say about a built-in chain, read or not
          sources(null, { [BUILT_IN]: version(BUILT_IN, shipped, shippedHistory) })
        );
        expect(l).toMatchObject({ origin: 'builtIn', case: expected });
      }
  });

  it('a copy edited outside BinEye is changed here, not made by a newer BinEye', () => {
    const l = lineageOf(
      version(BUILT_IN, 2, [1]),
      sources({}, { [BUILT_IN]: version(BUILT_IN, 1, []) }),
      { changedOutside: true }
    );
    expect(l.case).toBe('changedHere');
  });

  it('a built-in chain this BinEye does not ship', () => {
    expect(lineageOf(version(BUILT_IN, 1, []), sources({}))).toEqual({
      origin: 'builtIn',
      case: 'notShipped',
      source: null,
    });
  });
});

describe('origins and the document', () => {
  it('an op-style id is built in; a ch- id is the library’s when it holds it', () => {
    const library = new Map([[USER, { id: USER }]]);
    expect(chainOrigin(BUILT_IN, library)).toBe('builtIn');
    expect(chainOrigin(USER, library)).toBe('library');
    expect(chainOrigin(`ch-${'b'.repeat(32)}`, library)).toBe('document');
    expect(chainOrigin(USER, null)).toBe('document');
  });

  it('every version of a document, with its flags', () => {
    const a = version(USER, 2, [1], { keptHere: true });
    const b = version(USER, 3, [1]);
    const c = version(BUILT_IN, 7, [6]);
    const lib = { [USER]: { id: USER, chain: version(USER, 1, []) } };
    const map = documentLineage(
      [a, b, c],
      sources(lib, { [BUILT_IN]: version(BUILT_IN, 6, []) }),
      new Set([versionKey(c)])
    );
    expect(map.get(versionKey(a))?.case).toBe('kept');
    expect(map.get(versionKey(b))?.case).toBe('changedHere');
    expect(map.get(versionKey(c))?.case).toBe('changedHere');
    expect(keptHereOf(a)).toBe(true);
    expect(keptHereOf(b)).toBe(false);
  });

  it('only the three marks have a glyph', () => {
    const glyphs = (
      [
        'same',
        'newerAtSource',
        'changedHere',
        'kept',
        'bothChanged',
        'notInLibrary',
        'madeByNewer',
        'notShipped',
        'sourceUnreadable',
        'unknown',
      ] as const
    ).filter(caseHasMark);
    expect(glyphs).toEqual(['newerAtSource', 'changedHere', 'bothChanged']);
  });
});

describe('what Add to library does with one chain', () => {
  it.each([
    ['not there', undefined, 'add'],
    ['an ancestor there', { id: USER, chain: version(USER, 1, []) }, 'replace'],
    ['a descendant there', { id: USER, chain: version(USER, 3, [2]) }, 'newerInLibrary'],
    ['the same hash', { id: USER, chain: version(USER, 2, []) }, 'same'],
    ['both changed', { id: USER, chain: version(USER, 4, [1]) }, 'bothChanged'],
    ['an unreadable file', { id: USER }, 'unreadable'],
  ] as const)('%s', (_what, held, expected) => {
    expect(addCaseOf(version(USER, 2, [1]), held)).toBe(expected);
  });
});

describe('a presentation-only push', () => {
  it('the same hash with another name or layout differs; Keep it here never counts', () => {
    const a = version(USER, 1, [], { card: { name: 'A' }, view: { zoom: 1 } });
    expect(presentationDiffers(a, { ...a })).toBe(false);
    expect(presentationDiffers(a, { ...a, card: { name: 'B' } } as ChainDoc)).toBe(true);
    expect(presentationDiffers(a, { ...a, view: { zoom: 2 } } as unknown as ChainDoc)).toBe(true);
    expect(presentationDiffers({ ...a, keptHere: true } as ChainDoc, a)).toBe(false);
    expect(presentationDiffers(a, version(USER, 2, [1]))).toBe(false);
  });
});
