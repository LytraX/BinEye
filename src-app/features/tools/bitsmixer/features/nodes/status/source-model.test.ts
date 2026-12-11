import type { SourceRuntime } from '@/bitsmixer/stores/source-store';
import { sheetLine, sourceView, type SourceFacts } from './source-model';
import { EMBED_HARD_MAX_BYTES } from '@/bitsmixer/features/document/embed-limits';

const facts: SourceFacts = { host: 'desktop', awaiting: 1, size: n => `${n} B` };

function linked(p: Partial<SourceRuntime> = {}): SourceRuntime {
  return {
    ref: {
      id: 's1',
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'cap.pcap',
      path: { relative: 'data/cap.pcap', absolute: 'D:\\x\\data\\cap.pcap' },
      fingerprint: { size: 10 },
    },
    state: 'ready',
    value: { file: 'f1' },
    size: 10,
    ...p,
  };
}

describe('a source in the File node', () => {
  it('ready and linked: no glyph; Embed and Remove', () => {
    const v = sourceView(linked({ resolvedPath: 'D:\\x\\data\\cap.pcap' }), facts);
    expect(v).toMatchObject({ glyph: null, actions: ['embed', 'removeLink'] });
    expect(v?.lines[0]).toEqual({
      key: 'readyLinked',
      values: { path: 'D:\\x\\data\\cap.pcap', size: '10 B' },
    });
  });

  it('disables embedding over the hard limit and explains the limit', () => {
    const view = sourceView(linked({ size: EMBED_HARD_MAX_BYTES + 1 }), facts);
    expect(view?.actions).toContain('embed');
    expect(view?.disabled).toEqual(['embed']);
    expect(view?.lines).toContainEqual({
      key: 'embedLimit',
      values: { max: facts.size(EMBED_HARD_MAX_BYTES) },
    });
  });

  it('each state its glyph and actions', () => {
    const cases: [Partial<SourceRuntime>, string | null, string[]][] = [
      [{ state: 'changed', value: null, now: { size: 12 } }, 'dot', ['reload', 'removeLink']],
      [{ state: 'missing', value: null }, 'brokenLink', ['locate', 'removeLink']],
      [{ state: 'needs-permission', value: null }, 'lock', ['grant']],
      [{ state: 'awaiting-approval', value: null }, 'shield', ['allow', 'dontRead']],
      [
        { state: 'unsupported-here', value: null, detail: 'pickAgain' },
        'dimLink',
        ['pickAgain', 'removeLink'],
      ],
      [{ state: 'unsupported-here', value: null, detail: 'device' }, 'dimLink', ['removeLink']],
      [{ state: 'blocked', value: null, detail: 'virus' }, 'warning', ['retry']],
      [{ state: 'error', value: null, detail: 'boom' }, 'warning', ['retry', 'removeLink']],
    ];
    for (const [p, glyph, actions] of cases) {
      const v = sourceView(linked(p), facts);
      expect(v?.glyph ?? null).toBe(glyph);
      expect(v?.actions).toEqual(actions);
    }
  });

  it('the web finds a missing link again by picking it; Allow all with several to review', () => {
    expect(sourceView(linked({ state: 'missing' }), { ...facts, host: 'web' })?.actions[0]).toBe(
      'pickAgain'
    );
    expect(
      sourceView(linked({ state: 'awaiting-approval' }), { ...facts, awaiting: 3 })?.actions
    ).toEqual(['allow', 'allowAll', 'dontRead']);
  });

  it('a network path and a link pointing elsewhere say so', () => {
    expect(
      sourceView(linked({ state: 'awaiting-approval', network: true }), facts)?.lines[0].key
    ).toBe('awaitingNetwork');
    expect(
      sourceView(linked({ state: 'awaiting-approval', detail: 'real:C:\\secret' }), facts)?.lines[0]
    ).toEqual({
      key: 'awaitingReal',
      values: { real: 'C:\\secret' },
    });
  });

  it('embedded: no glyph; its data out as a file, or linked instead (the desktop)', () => {
    const s: SourceRuntime = {
      ref: {
        id: 's2',
        kind: 'file',
        kindVersion: 1,
        mode: 'embedded',
        name: 'k',
        size: 3,
        entry: 'sources/s2/1.bin',
        masking: null,
      },
      state: 'ready',
      value: { entry: { doc: 'w', name: 'sources/s2/1.bin' } },
      size: 3,
    };
    expect(sourceView(s, facts)?.actions).toEqual(['saveDataAs', 'linkInstead']);
    expect(sourceView(s, { ...facts, host: 'web' })?.actions).toEqual(['saveDataAs']);
    expect(
      sourceView({ ...s, state: 'error', value: null, detail: 'entryMissing' }, facts)?.lines[0].key
    ).toBe('entryMissing');
  });

  describe('an embedded source’s file', () => {
    const origin = {
      name: 'pom.xml',
      path: { absolute: 'D:\\Projects\\Acc\\pom.xml', platform: 'windows' },
      size: 3,
    };
    function emb(kind: 'file' | 'data', o: object | null): SourceRuntime {
      return {
        ref: {
          id: 's5',
          kind,
          kindVersion: 1,
          mode: 'embedded',
          name: 'pom.xml',
          size: 3,
          entry: 'sources/s5/1.bin',
          masking: null,
          ...(o ? { origin: o } : {}),
        } as SourceRuntime['ref'],
        state: 'ready',
        value: { entry: { doc: 'w', name: 'sources/s5/1.bin' } },
        size: 3,
      };
    }
    it('a File node’s data with an origin: Update and Link to this file first', () => {
      expect(sourceView(emb('file', origin), facts)?.actions).toEqual([
        'update',
        'linkOrigin',
        'saveDataAs',
        'linkInstead',
      ]);
      expect(sourceView(emb('file', origin), { ...facts, host: 'vscode' })?.actions).toEqual([
        'update',
        'linkOrigin',
        'saveDataAs',
        'linkInstead',
      ]);
    });
    it('an Input’s loaded file: Update only (an Input never links, nodes 2.3)', () => {
      expect(sourceView(emb('data', origin), facts)?.actions).toEqual(['update', 'saveDataAs']);
    });
    it('no origin, or one without a path on the desktop: nothing new', () => {
      expect(sourceView(emb('file', null), facts)?.actions).toEqual(['saveDataAs', 'linkInstead']);
      expect(sourceView(emb('file', { name: 'pom.xml', size: 3 }), facts)?.actions).toEqual([
        'saveDataAs',
        'linkInstead',
      ]);
    });
    it('the web: Update with a kept handle, else Pick again…', () => {
      const web = { ...facts, host: 'web' as const };
      const named = { name: 'pom.xml', size: 3 };
      expect(sourceView(emb('file', named), { ...web, kept: true })?.actions).toEqual([
        'update',
        'saveDataAs',
      ]);
      expect(sourceView(emb('file', named), web)?.actions).toEqual(['pickUpdate', 'saveDataAs']);
      expect(sourceView(emb('file', null), web)?.actions).toEqual(['saveDataAs']);
    });
    it('typed bytes from a loaded file (inline): Update', () => {
      const s: SourceRuntime = {
        ref: {
          id: 's6',
          kind: 'data',
          kindVersion: 1,
          mode: 'inline',
          form: 'hex',
          value: '00',
          name: 'pom.xml',
          origin,
        },
        state: 'ready',
        value: { hex: '00' },
        size: 1,
      };
      expect(sourceView(s, facts)?.actions).toEqual(['update']);
    });
    it('linked, changed and the rest keep their actions', () => {
      expect(sourceView(linked(), facts)?.actions).toEqual(['embed', 'removeLink']);
      expect(
        sourceView(linked({ state: 'changed', value: null, now: { size: 12 } }), facts)?.actions
      ).toEqual(['reload', 'removeLink']);
    });
  });

  it('typed bytes show nothing', () => {
    expect(
      sourceView(
        {
          ref: { id: 's3', kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '' },
          state: 'ready',
          value: { hex: '' },
          size: 0,
        },
        facts
      )
    ).toBeNull();
  });

  it('a text in an encoding this build lacks says which, and offers nothing to do', () => {
    const v = sourceView(
      {
        ref: {
          id: 's4',
          kind: 'data',
          kindVersion: 2,
          mode: 'inline',
          form: 'text',
          encoding: 'shift_jis',
          value: 'テキスト',
        } as SourceRuntime['ref'],
        state: 'unsupported-here',
        value: null,
        size: null,
        detail: 'encoding',
      },
      facts
    );
    expect(v?.glyph).toBe('dimLink');
    expect(v?.actions).toEqual([]);
    expect(v?.lines[0]).toMatchObject({
      key: 'unsupported.encoding',
      values: { encoding: 'shift_jis' },
    });
  });
});

// Where a loaded file lives: the popover's path, size, time, and its two actions
describe('where the file lives', () => {
  const origin = {
    name: 'key.bin',
    path: { absolute: 'D:\\cases\\key.bin', platform: 'windows' },
    size: 32,
    loadedAt: '2026-11-19T20:00:00.000Z',
  };
  const input = (ref: Record<string, unknown>): SourceRuntime => ({
    ref: { id: 's4', kind: 'data', kindVersion: 1, ...ref } as SourceRuntime['ref'],
    state: 'ready',
    value: { hex: '00' },
    size: 1,
  });

  it('a link: its resolved path, its size; Show in folder on the desktop and VS Code, not the web', () => {
    const l = sourceView(linked({ resolvedPath: 'D:\\x\\data\\cap.pcap' }), facts)?.location;
    expect(l).toEqual({
      name: 'cap.pcap',
      path: 'D:\\x\\data\\cap.pcap',
      size: 10,
      loadedAt: null,
      linked: true,
      browser: false,
      canReveal: true,
    });
    expect(sourceView(linked(), { ...facts, host: 'vscode' })?.location?.canReveal).toBe(true);
  });

  it("an Input's loaded file, inline or in an entry: the path it was loaded from, its size and time", () => {
    const inline = input({ mode: 'inline', form: 'hex', value: '00', name: 'key.bin', origin });
    const v = sourceView(inline, facts);
    // The file read again
    expect(v).toMatchObject({ glyph: null, lines: [], actions: ['update'] });
    expect(v?.location).toMatchObject({
      name: 'key.bin',
      path: 'D:\\cases\\key.bin',
      size: 32,
      loadedAt: origin.loadedAt,
      canReveal: true,
      browser: false,
    });
    const entry = input({
      mode: 'embedded',
      size: 5000,
      entry: 'e',
      masking: null,
      name: 'key.bin',
      origin,
    });
    expect(sourceView(entry, facts)?.location?.path).toBe('D:\\cases\\key.bin');
    expect(sourceView(entry, facts)?.actions).toEqual(['update', 'saveDataAs']);
  });

  it('picked in the browser: no path, no folder; the name and the line that says why', () => {
    const web = input({
      mode: 'inline',
      form: 'hex',
      value: '00',
      name: 'key.bin',
      origin: { name: 'key.bin', size: 32, loadedAt: origin.loadedAt },
    });
    expect(sourceView(web, { ...facts, host: 'web' })?.location).toMatchObject({
      name: 'key.bin',
      path: null,
      browser: true,
      canReveal: false,
    });
  });

  it("an embedded file keeps its link's path as origin (Embed in the sheet)", () => {
    const s: SourceRuntime = {
      ref: {
        id: 's5',
        kind: 'file',
        kindVersion: 1,
        mode: 'embedded',
        name: 'cap.pcap',
        size: 10,
        entry: 'sources/s5/1.bin',
        masking: null,
        origin: {
          name: 'cap.pcap',
          path: { absolute: 'D:\\x\\cap.pcap' },
          fingerprint: { size: 10 },
        },
      },
      state: 'ready',
      value: { entry: { doc: 'w', name: 'sources/s5/1.bin' } },
      size: 10,
    };
    expect(sourceView(s, facts)?.location).toMatchObject({ path: 'D:\\x\\cap.pcap', size: 10 });
  });

  it('a sheet from before fix 1 (a name, no origin): the name only; typed bytes: nothing', () => {
    expect(
      sourceView(input({ mode: 'inline', form: 'hex', value: '00', name: 'old.bin' }), facts)
        ?.location
    ).toMatchObject({ name: 'old.bin', path: null, canReveal: false, browser: false });
    expect(sourceView(input({ mode: 'inline', form: 'hex', value: '00' }), facts)).toBeNull();
  });
});

describe("the sheet's line", () => {
  it('review first, then permission, then attention; links not read are left out', () => {
    const a = linked({ state: 'awaiting-approval' });
    const p = linked({ state: 'needs-permission' });
    const m = linked({ state: 'missing' });
    expect(sheetLine([a, p, m], () => false)).toEqual({ kind: 'review', count: 1 });
    expect(sheetLine([a, p, m], () => true)).toEqual({ kind: 'permission', count: 1 });
    expect(sheetLine([m, linked()], () => false)).toEqual({
      kind: 'attention',
      count: 1,
      linkedOnly: true,
    });
    expect(sheetLine([linked()], () => false)).toBeNull();
  });

  it('counts embedded inputs apart from linked files in its attention line', () => {
    const missing = linked({ state: 'missing' });
    const embedded = linked({
      ref: { id: 's2', kind: 'file', kindVersion: 1, mode: 'embedded', name: 'k.bin' },
      state: 'error',
      detail: 'entryMissing',
    });
    const data = linked({
      ref: { id: 's3', kind: 'data', kindVersion: 1, mode: 'embedded' },
      state: 'error',
      detail: 'entryMissing',
    });
    // An embedded input's error alone: not a linked file
    expect(sheetLine([embedded], () => false)).toEqual({
      kind: 'attention',
      count: 1,
      linkedOnly: false,
    });
    expect(sheetLine([missing, embedded, data], () => false)).toEqual({
      kind: 'attention',
      count: 3,
      linkedOnly: false,
    });
    expect(sheetLine([missing, linked({ state: 'changed' })], () => false)).toEqual({
      kind: 'attention',
      count: 2,
      linkedOnly: true,
    });
  });
});
