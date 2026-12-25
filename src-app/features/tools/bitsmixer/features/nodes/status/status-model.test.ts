import { specOf } from '@shared/tools/bitsmixer/ops';
import { iconState, secondsLeft, statusStates, StatusFacts } from './status-model';

const aes = specOf('cipher.aes.decrypt');
const b64 = specOf('encode.base64.decode');

function facts(extra: Partial<StatusFacts>): StatusFacts {
  return { nodeId: 'n1', host: 'desktop', multiThreaded: false, spilledBytes: 0, ...extra };
}

describe('the status icon', () => {
  it('shows nothing when all is well on the desktop', () => {
    expect(statusStates(facts({ spec: aes, status: { state: 'done' } }))).toEqual([]);
    expect(iconState([])).toBeNull();
  });

  it('puts running first, then errors, then the speed notes', () => {
    const states = statusStates(
      facts({
        spec: aes,
        host: 'web',
        spilledBytes: 1 << 20,
        status: { state: 'running', done: 10, total: 100 },
      })
    );
    expect(states.map(s => s.kind)).toEqual(['running', 'spilling', 'slower', 'singleThreaded']);
    expect(iconState(states)?.kind).toBe('running');
    expect(states[2].factor).toBe(0.2);
  });

  it('tells input errors from limit errors, and keeps an upstream error for its own node', () => {
    const input = statusStates(
      facts({
        status: {
          state: 'error',
          error: { key: 'encode.base64.decode.errors.invalidCharacter', values: {}, node: 'n1' },
        },
        spec: b64,
      })
    );
    expect(input.map(s => s.kind)).toEqual(['inputError']);
    const limit = statusStates(
      facts({
        status: { state: 'error', error: { key: 'engine.errors.limitMemory', values: {} } },
      })
    );
    expect(limit.map(s => s.kind)).toEqual(['limitError']);
    const upstream = statusStates(
      facts({
        status: {
          state: 'error',
          error: { key: 'encode.base64.decode.errors.invalidCharacter', values: {}, node: 'n0' },
        },
      })
    );
    expect(upstream).toEqual([]);
  });

  it('has no glyph for no input: the strip says it', () => {
    const states = statusStates(
      facts({
        status: {
          state: 'error',
          error: { key: 'engine.errors.inputMissing', values: { name: 'in' }, node: 'n1' },
        },
      })
    );
    expect(states.map(s => s.kind)).toEqual(['noInput']);
    expect(iconState(states)).toBeNull();
  });

  it('no input, told by the sheet, has no glyph either', () => {
    const states = statusStates(facts({ spec: b64, missingInput: 'in' }));
    expect(states).toEqual([{ kind: 'noInput', port: 'in' }]);
    expect(iconState(states)).toBeNull();
  });

  it('no input, told by the engine and the sheet, is said once, with its port', () => {
    const error = { key: 'engine.errors.inputMissing', values: { name: 'in' }, node: 'n1' };
    const states = statusStates(facts({ status: { state: 'error', error }, missingInput: 'key' }));
    expect(states).toEqual([{ kind: 'noInput', port: 'key' }]);
  });

  it('a cut output, from the status or the strip', () => {
    const states = statusStates(
      facts({
        status: { state: 'cut', cut: { limit: 'outputBudget', value: '256 MiB' } },
        host: 'web',
        spec: b64,
      })
    );
    expect(states.map(s => s.kind)).toEqual(['cut', 'singleThreaded']);
  });

  it("an op stopped at its own most (Strings' Most matches): a note, not an error", () => {
    const states = statusStates(
      facts({ spec: b64, status: { state: 'done' }, truncated: { count: 1048576 } })
    );
    expect(states).toEqual([{ kind: 'truncated', count: 1048576 }]);
    expect(iconState(states)?.kind).toBe('truncated');
    // Not while it runs again
    const running = statusStates(
      facts({ spec: b64, status: { state: 'running' }, truncated: { count: 3 } })
    );
    expect(running.map(s => s.kind)).not.toContain('truncated');
  });

  it("a weak DES key (the op's Weak key output): a note, never an error", () => {
    for (const weak of [1, 2, 3]) {
      const states = statusStates(facts({ spec: b64, status: { state: 'done' }, weakKey: weak }));
      expect(states).toEqual([{ kind: 'weakKey', weak }]);
      expect(iconState(states)?.kind).toBe('weakKey');
    }
    // None for an ordinary key (0, or no value read yet), nor while it runs again
    expect(statusStates(facts({ spec: b64, status: { state: 'done' }, weakKey: 0 }))).toEqual([]);
    expect(statusStates(facts({ spec: b64, status: { state: 'done' }, weakKey: null }))).toEqual(
      []
    );
    const running = statusStates(facts({ spec: b64, status: { state: 'running' }, weakKey: 1 }));
    expect(running.map(s => s.kind)).not.toContain('weakKey');
    // After a cut or Strings' note, before the speed notes
    const both = statusStates(
      facts({ spec: b64, host: 'web', status: { state: 'done' }, weakKey: 1 })
    );
    expect(both.map(s => s.kind)).toEqual(['weakKey', 'singleThreaded']);
  });

  it('hides the speed notes when the sheet asks', () => {
    const states = statusStates(facts({ spec: aes, host: 'web', hideSpeedNotes: true }));
    expect(states).toEqual([]);
  });

  it('desktop only on the web for an op without a WebAssembly build', () => {
    if (!b64) throw new Error('no Base64 decode');
    const spec = { ...b64, engines: { native: true, wasm: false } };
    const states = statusStates(facts({ spec, host: 'web' }));
    expect(states[0].kind).toBe('desktopOnly');
  });
});

describe('secondsLeft', () => {
  it('needs a second of progress and a known total', () => {
    expect(secondsLeft(10, 100, 500)).toBeNull();
    expect(secondsLeft(0, 100, 2000)).toBeNull();
    expect(secondsLeft(10, 0, 2000)).toBeNull();
    expect(secondsLeft(25, 100, 1000)).toBe(3);
    expect(secondsLeft(99, 100, 10000)).toBe(1);
  });

  // A custom alphabet the field holds and doesn't send
  it('says when a parameter’s field holds a refused text, and what the output still uses', () => {
    const draft = {
      param: 'custom',
      problem: 'The custom alphabet has 57 characters',
      kept: 'abc',
    };
    const states = statusStates(facts({ spec: b64, drafts: [draft] }));
    expect(states).toEqual([{ kind: 'draft', draft }]);
    expect(iconState(states)?.kind).toBe('draft');
    // Below the node's own errors, above the speed notes
    const both = statusStates(
      facts({
        spec: aes,
        host: 'web',
        drafts: [draft],
        status: {
          state: 'error',
          error: { key: 'cipher.aes.decrypt.errors.keyLength', values: {}, node: 'n1' },
        },
      })
    );
    expect(both.map(s => s.kind)).toEqual(['inputError', 'draft', 'slower', 'singleThreaded']);
  });
});

it('keeps a changed-outside notice alongside an item’s failure inside a chain', () => {
  const notice = {
    key: 'tools.bitsmixer.document.chain.outside' as const,
    values: { name: 'Example' },
  };
  const error = {
    key: 'encode.base64.decode.errors.invalidCharacter',
    node: 'n1/dec',
    values: { byte: '21', offset: '0', item: '7', items: '12' },
  };
  const states = statusStates(
    facts({
      isChain: true,
      chainNotice: notice,
      status: { state: 'error', error, innerOp: 'encode.base64.decode' },
    })
  );
  expect(states).toEqual([
    { kind: 'inputError', error, innerOp: 'encode.base64.decode' },
    { kind: 'chainChanged', notice },
  ]);
  expect(iconState(states)?.kind).toBe('inputError');
});

describe('a chain instance’s marks against its source', () => {
  const lineage = (c: string, origin = 'library') =>
    ({ case: c, origin }) as StatusFacts['lineage'];

  it('each case its state, its source named; the same version and kept say nothing', () => {
    const kinds = (c: string, origin?: string) =>
      statusStates(facts({ isChain: true, lineage: lineage(c, origin) })).map(s => [
        s.kind,
        s.origin,
      ]);
    expect(kinds('newerAtSource')).toEqual([['chainNewer', 'library']]);
    expect(kinds('newerAtSource', 'builtIn')).toEqual([['chainNewer', 'builtIn']]);
    expect(kinds('changedHere')).toEqual([['chainChangedHere', 'library']]);
    expect(kinds('bothChanged')).toEqual([['chainBothChanged', 'library']]);
    expect(kinds('notInLibrary', 'document')).toEqual([['chainNotInLibrary', 'document']]);
    expect(kinds('madeByNewer', 'builtIn')).toEqual([['chainMadeByNewer', 'builtIn']]);
    expect(kinds('notShipped', 'builtIn')).toEqual([['chainNotShipped', 'builtIn']]);
    expect(kinds('same')).toEqual([]);
    expect(kinds('kept')).toEqual([]);
    expect(kinds('unknown', 'document')).toEqual([]);
  });

  it('sits between Bypassed and Spilling, and the normal cases have no glyph', () => {
    const states = statusStates(
      facts({
        isChain: true,
        lineage: lineage('newerAtSource'),
        spilledBytes: 1,
        status: { state: 'running', done: 1, total: 2 },
      })
    );
    expect(states.map(s => s.kind)).toEqual(['running', 'chainNewer', 'spilling']);
    const bypassed = statusStates(
      facts({ isChain: true, lineage: lineage('bothChanged'), bypassed: true })
    );
    expect(bypassed.map(s => s.kind)).toEqual(['bypassed', 'chainBothChanged']);
    expect(iconState(statusStates(facts({ lineage: lineage('notInLibrary', 'document') })))).toBe(
      null
    );
    expect(iconState(statusStates(facts({ lineage: lineage('changedHere') })))?.kind).toBe(
      'chainChangedHere'
    );
  });
});
