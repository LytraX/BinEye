import { act, renderHook } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { i18n } from '@i18n';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { useChainEntries } from './chain-entries';

// The built-in chains as a map the test can replace, as a new BinEye's would be
let builtIn: ReadonlyMap<string, ChainDoc> = new Map();
jest.mock('@/bitsmixer/stores/builtin-versions', () => ({
  ...jest.requireActual('@/bitsmixer/stores/builtin-versions'),
  builtInVersions: () => builtIn,
}));

function chain(id: string, name: string): ChainDoc {
  const body = {
    id,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name },
    inputs: [],
    outputs: [],
    params: [],
    pair: null,
    sheet: { nodes: [], edges: [] },
    sources: [],
  } as unknown as ChainDoc;
  return { ...body, hash: hashChain(body) } as ChainDoc;
}

/** Two readers in one component, each with its own `useTranslation` and so its own `t` */
function useTwoReaders() {
  const first = useTranslation().t;
  const a = useChainEntries();
  const second = useTranslation().t;
  const b = useChainEntries();
  return { a, b, sameT: first === second };
}

describe('the chain entries every reader shares', () => {
  afterEach(async () => {
    await act(async () => {
      useChainsStore.setState({ versions: [] });
      useLibraryStore.setState({ entries: null });
      builtIn = new Map();
      await i18n.changeLanguage('en');
    });
  });

  it('gives readers with different translation functions the same arrays', () => {
    useChainsStore.setState({ versions: [chain('ch-' + '1'.repeat(32), 'One')] });
    const { result, rerender } = renderHook(() => useTwoReaders());
    expect(result.current.sameT).toBe(false);
    expect(result.current.a.entries).toBe(result.current.b.entries);
    expect(result.current.a.rows).toBe(result.current.b.rows);
    const before = result.current.a.entries;
    rerender();
    expect(result.current.a.entries).toBe(before);
    expect(result.current.b.entries).toBe(before);
  });

  it('works them out again when the chains, the library, the built-ins or the language change', async () => {
    useChainsStore.setState({ versions: [chain('ch-' + '1'.repeat(32), 'One')] });
    const { result, rerender } = renderHook(() => useTwoReaders());
    const seen = [result.current.a.entries];
    const changed = () => {
      const now = result.current.a.entries;
      expect(seen).not.toContain(now);
      expect(result.current.b.entries).toBe(now);
      seen.push(now);
    };
    act(() => useChainsStore.setState({ versions: [chain('ch-' + '2'.repeat(32), 'Two')] }));
    changed();
    act(() => useLibraryStore.setState({ entries: [] }));
    changed();
    // Only the built-ins: the next render reads them
    builtIn = new Map();
    rerender();
    changed();
    await act(() => i18n.changeLanguage('de'));
    changed();
    // Nothing changed: the same arrays
    rerender();
    expect(result.current.a.entries).toBe(seen[seen.length - 1]);
  });
});
