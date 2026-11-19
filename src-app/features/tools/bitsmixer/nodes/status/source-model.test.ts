import type { SourceRuntime } from '../../store/source-store';
import { sheetLine, sourceView, type SourceFacts } from './source-model';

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
