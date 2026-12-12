/**
 * The bar's flash: each refusal flashes its line once when it comes, whatever the render's timing;
 * the bar drawn again (a level left and opened again) never flashes.
 */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { goTo, openInstance, refuse } from '@/bitsmixer/stores/open-chain';
import { BreadcrumbBar } from './breadcrumb';

const xy = (x = 0) => ({ x, y: 0 });

function load(): void {
  const d = {
    id: `ch-${'b'.repeat(32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Pass' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
          ...xy(),
        },
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
          ...xy(400),
        },
      ],
      edges: [{ from: { node: 'c1', port: 'out' }, to: { node: 'c2', port: 'in' } }],
    },
    sources: [],
    view: { zoom: 1, pan: xy() },
  } as unknown as ChainDoc;
  const chain = { ...d, hash: hashChain(d) };
  useChainsStore.getState().setVersions({ versions: [chain], bases: {} });
  useSheetStore.setState({
    nodes: [
      {
        id: 'n1',
        kind: 'chain' as const,
        ...xy(),
        raw: { id: 'n1', type: 'chain', chain: chain.id, hash: chain.hash, params: {}, ...xy() },
        definition: chain,
        params: {},
      },
    ],
    edges: [],
  });
}

const refusal = { key: 'tools.bitsmixer.chainEdit.refused.file' as const, values: {} };
const flashing = () => document.querySelectorAll('[data-bm-flashing]').length;
/** A refused action's task over: the next refusal is another action's */
const nextTask = () => act(() => new Promise(r => setTimeout(r, 0)));

describe('the bar’s flash', () => {
  beforeEach(() => {
    goTo(0);
    load();
  });

  it('flashes once for each refusal, and never when drawn again', async () => {
    expect(openInstance('n1')).toBe(true);
    const first = render(<BreadcrumbBar />);
    expect(flashing()).toBe(0);
    act(() => refuse(refusal));
    expect(flashing()).toBe(1);
    const line = document.querySelector('[data-bm-flashing]') as HTMLElement;
    fireEvent.animationEnd(line);
    expect(flashing()).toBe(0);
    // Drawn again for the same refusal: nothing
    first.rerender(<BreadcrumbBar />);
    expect(flashing()).toBe(0);
    await nextTask();
    act(() => refuse(refusal));
    expect(flashing()).toBe(1);
    first.unmount();
    // Up and back: the bar is drawn anew, the refusal's words with it, and nothing flashes
    goTo(0);
    expect(openInstance('n1')).toBe(true);
    act(() => refuse(refusal));
    await nextTask();
    const again = render(<BreadcrumbBar />);
    expect(document.querySelector('[data-bm-breadcrumb-note="refused"]')).not.toBeNull();
    expect(flashing()).toBe(0);
    again.unmount();
  });
});
