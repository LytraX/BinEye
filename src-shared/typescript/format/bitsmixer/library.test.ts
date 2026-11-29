/** @jest-environment node */
import en from '../../../../src-app/i18n/languages/en/tools/bitsmixer';
import {
  rev,
  testChain,
  testChainId,
  testFileText,
} from '../../tools/bitsmixer/library/test-support';
import cases from './library-cases.json';
import {
  isLibraryChainId,
  isRemovedExpired,
  isRevision,
  newRevision,
  LIBRARY_REMOVED_MS,
  libraryFileName,
  libraryFileText,
  libraryHeader,
  libraryTextOf,
  libraryIdOfName,
  parseRemovedName,
  readLibraryFile,
  removedName,
  removedStamp,
  stampTime,
} from './library';

const id1 = testChainId(1);

function withFields(text: string, change: (o: Record<string, unknown>) => void): string {
  const o = JSON.parse(text) as Record<string, unknown>;
  change(o);
  return JSON.stringify(o);
}

function words(key: string): string | undefined {
  const path = key.replace(/^tools\.bitsmixer\./, '').split('.');
  let at: unknown = en;
  for (const k of path) at = (at as Record<string, unknown> | undefined)?.[k];
  return typeof at === 'string' ? at : undefined;
}

describe('the library file', () => {
  test('a file written is read back whole, with its revision token', () => {
    const chain = testChain(1, 'Strip PEM');
    const inner = testChain(2, 'Inner');
    const text = libraryFileText({ revision: rev(7), chain, uses: [inner] });
    const o = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(o)).toEqual(['tool', 'version', 'revision', 'chain', 'uses']);
    expect(o).toMatchObject({ tool: 'bitsmixer-library', version: 1, revision: rev(7) });
    const r = readLibraryFile(text, id1);
    expect(r).toMatchObject({ ok: true, revision: rev(7), id: id1 });
    if (!r.ok) throw new Error('unreadable');
    expect(r.chain.hash).toBe(chain.hash);
    expect(r.chain.card.name).toBe('Strip PEM');
    expect(r.uses.map(u => u.id)).toEqual([testChainId(2)]);
    expect(r.changedOutside).toBeUndefined();
  });

  test('the header: what a host checks before a write', () => {
    expect(libraryHeader(testFileText(1, 3))).toEqual({ ok: true, revision: rev(3), id: id1 });
  });

  test('a new revision token is a token, and never the same twice', () => {
    const made = new Set(Array.from({ length: 1000 }, () => newRevision()));
    expect(made.size).toBe(1000);
    for (const r of made) expect(isRevision(r)).toBe(true);
  });

  const unreadable: [string, string, string][] = [
    ['not JSON', '{"tool": ', 'json'],
    ['another tool', JSON.stringify({ tool: 'words', version: 1 }), 'tool'],
    ['an array', '[]', 'tool'],
    ['a newer version', withFields(testFileText(1, 2), o => (o.version = 2)), 'newerVersion'],
    ['version 0', withFields(testFileText(1, 2), o => (o.version = 0)), 'schema'],
    ['no uses', withFields(testFileText(1, 2), o => delete o.uses), 'schema'],
    ['no revision', withFields(testFileText(1, 2), o => delete o.revision), 'revision'],
    ['a number for a revision', withFields(testFileText(1, 2), o => (o.revision = 2)), 'revision'],
    ['a short token', withFields(testFileText(1, 2), o => (o.revision = 'r-12')), 'revision'],
    ['a chain without an id', withFields(testFileText(1, 2), o => (o.chain = {})), 'id'],
  ];
  test.each(unreadable)('%s is unreadable, with words', (_what, text, code) => {
    const r = readLibraryFile(text);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason.key).toBe(`tools.bitsmixer.library.file.${code}`);
    expect(words(r.reason.key)).toBeTruthy();
    expect(libraryHeader(text).ok).toBe(false);
  });

  test("a newer version's revision is still read (a write over it is refused as unreadable)", () => {
    const r = libraryHeader(withFields(testFileText(1, 4), o => (o.version = 2)));
    expect(r).toMatchObject({ ok: false, revision: rev(4) });
  });

  test('a file named for another chain is unreadable', () => {
    const r = readLibraryFile(testFileText(1, 1), testChainId(2));
    expect(r).toMatchObject({ ok: false, reason: { key: 'tools.bitsmixer.library.file.id' } });
  });

  test('a built-in chain is never a library entry', () => {
    const text = withFields(testFileText(1, 1), o => {
      (o.chain as Record<string, unknown>).id = 'encode.pem.strip-decode';
    });
    expect(readLibraryFile(text)).toMatchObject({
      ok: false,
      reason: { key: 'tools.bitsmixer.library.file.builtIn' },
    });
    expect(words('tools.bitsmixer.library.file.builtIn')).toBeTruthy();
  });

  test("a definition that fails the format's checks: the definition's own words", () => {
    const text = withFields(testFileText(1, 1), o => {
      const chain = o.chain as { sheet: { nodes: Record<string, unknown>[] } };
      chain.sheet.nodes.push({ id: 'f', type: 'source', x: 0, y: 0, kind: 'file' });
    });
    const r = readLibraryFile(text, id1);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason.key).toMatch(/^tools\.bitsmixer\.document\.chain\./);
    expect(r.revision).toBe(rev(1));
  });

  test('a nested chain missing from uses makes the file unreadable', () => {
    const inner = testChain(2);
    const outer = testChain(1);
    outer.sheet.nodes.push({
      id: 'n',
      type: 'chain',
      x: 0,
      y: 0,
      chain: inner.id,
      hash: inner.hash,
      params: {},
    } as never);
    const text = libraryFileText({ revision: rev(1), chain: outer, uses: [] });
    expect(readLibraryFile(text)).toMatchObject({
      ok: false,
      reason: { key: 'tools.bitsmixer.document.chain.missing' },
    });
    expect(
      readLibraryFile(libraryFileText({ revision: rev(1), chain: outer, uses: [inner] })).ok
    ).toBe(true);
  });

  test("a hash edited by hand: read with the right one, and the reader's notice", () => {
    const text = withFields(testFileText(1, 1), o => {
      (o.chain as Record<string, unknown>).hash = `sha256:${'1'.repeat(64)}`;
    });
    const r = readLibraryFile(text);
    expect(r).toMatchObject({
      ok: true,
      changedOutside: { key: 'tools.bitsmixer.document.chain.outside' },
    });
    if (r.ok) expect(r.chain.hash).toBe(testChain(1).hash);
  });

  test('unknown fields are kept by the reader (a loose object)', () => {
    const text = withFields(testFileText(1, 1), o => (o.later = { x: 1 }));
    expect(readLibraryFile(text).ok).toBe(true);
  });
});

describe('names', () => {
  test("a chain's file name and back", () => {
    expect(libraryFileName(id1)).toBe(`${id1}.json`);
    expect(libraryIdOfName(`${id1}.json`)).toBe(id1);
    for (const name of [
      `${id1}.json.1a2b.tmp`,
      `${id1}.json.crswap`,
      'encode.pem.strip-decode.json',
      '.lock',
      `${id1.toUpperCase()}.json`,
    ])
      expect(libraryIdOfName(name)).toBeNull();
  });

  test('library ids are the user’s chains only', () => {
    expect(isLibraryChainId(id1)).toBe(true);
    expect(isLibraryChainId('encode.pem.strip-decode')).toBe(false);
    expect(isLibraryChainId('ch-123')).toBe(false);
    expect(isLibraryChainId('../x')).toBe(false);
  });

  test('a removed file names its chain and its time, to the millisecond, in UTC', () => {
    const at = Date.UTC(2026, 10, 29, 12, 46, 51, 123);
    expect(removedStamp(at)).toBe('20261129T124651123Z');
    expect(stampTime('20261129T124651123Z')).toBe(at);
    const name = removedName(id1, removedStamp(at));
    expect(name).toBe(`${id1}.20261129T124651123Z.json`);
    expect(parseRemovedName(name)).toEqual({ id: id1, stamp: '20261129T124651123Z', time: at });
  });

  test.each([
    `${testChainId(1)}.json`,
    `${testChainId(1)}.20261129T124651Z.json`,
    `${testChainId(1)}.20261332T124651123Z.json`,
    `x.20261129T124651123Z.json`,
    `${testChainId(1)}.20261129T124651123Z.json.tmp`,
  ])('not a removed file: %s', name => {
    expect(parseRemovedName(name)).toBeNull();
  });
});

describe('30 days', () => {
  const removed = Date.UTC(2026, 10, 1, 0, 0, 0, 0);
  test('kept until 30 days have passed, to the millisecond', () => {
    expect(isRemovedExpired(removed, removed)).toBe(false);
    expect(isRemovedExpired(removed, removed + LIBRARY_REMOVED_MS - 1)).toBe(false);
    expect(isRemovedExpired(removed, removed + LIBRARY_REMOVED_MS)).toBe(true);
    expect(LIBRARY_REMOVED_MS).toBe(30 * 86_400_000);
  });
});

// The rules the desktop's C++ runs too (src-bin/bitsmixer/tests/library_tests.cpp): both agree on
// every case of library-cases.json
describe('the shared cases', () => {
  test.each(cases.headers.map(c => [c.name, c] as const))('header: %s', (_name, c) => {
    // A text as a host reads it: its UTF-8 bytes, read strictly
    const bytes =
      'hex' in c && c.hex !== undefined
        ? Uint8Array.from(c.hex.match(/../g) ?? [], h => parseInt(h, 16))
        : new TextEncoder().encode(c.text);
    const h = libraryHeader(libraryTextOf(bytes));
    expect(h.ok).toBe(c.ok);
    if (h.ok && c.ok)
      expect({ revision: h.revision, id: h.id }).toEqual({ revision: c.revision, id: c.id });
  });

  test('revision tokens', () => {
    for (const r of cases.revisions.valid) expect([r, isRevision(r)]).toEqual([r, true]);
    for (const r of cases.revisions.invalid) expect([r, isRevision(r)]).toEqual([r, false]);
  });

  test.each(cases.stamps.map(c => [c.stamp, c.time] as const))('stamp %p', (stamp, time) => {
    expect(stampTime(stamp)).toBe(time);
    if (time !== null) expect(removedStamp(time)).toBe(stamp);
  });

  test('library ids', () => {
    for (const id of cases.ids.library) expect([id, isLibraryChainId(id)]).toEqual([id, true]);
    for (const id of cases.ids.notLibrary) expect([id, isLibraryChainId(id)]).toEqual([id, false]);
  });

  test('chain ids in a header', () => {
    const text = (id: string) =>
      withFields(testFileText(1, 1), o => ((o.chain as { id: string }).id = id));
    for (const id of cases.chainIds.valid)
      expect([id, libraryHeader(text(id)).ok]).toEqual([id, true]);
    for (const id of cases.chainIds.invalid)
      expect([id, libraryHeader(text(id)).ok]).toEqual([id, false]);
  });

  test.each(cases.removedNames.map(c => [c.name, c.id] as const))('removed name %p', (name, id) => {
    expect(parseRemovedName(name)?.id ?? null).toBe(id);
  });
});
