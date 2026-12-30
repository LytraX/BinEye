/**
 * The chain's properties and a press outside: only a text typed here and left wrong holds them
 * open; a stored value that fails its check shows its problem and never holds them; a close asked
 * several ways closes once. The name counts its characters against its cap.
 */
import '@i18n';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { ChainProperties } from './chain-properties';

const xy = (x = 0) => ({ x, y: 0 });

/** A chain whose stored description fails the one-line check, opened from its instance */
function load(): void {
  const d = {
    id: `ch-${'c'.repeat(32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Pass', description: 'Two\nlines' },
    inputs: [
      { port: 'i1', node: 'c1' },
      { port: 'i2', node: 'c3' },
    ],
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
        {
          id: 'c3',
          type: 'chainInput',
          port: 'i2',
          name: 'Key',
          order: 1,
          valueType: 'bytes',
          ...xy(),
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
  expect(openInstance('n1')).toBe(true);
}

/** A press on the page outside the popover: the window's pointer down, then the click */
function pressOutside(): void {
  fireEvent.pointerDown(document.body);
  fireEvent.mouseDown(document.body);
  fireEvent.mouseUp(document.body);
  fireEvent.click(document.body);
}

const frame = () => act(() => new Promise(r => requestAnimationFrame(() => r(undefined))));

describe('the chain’s properties and a press outside', () => {
  beforeEach(() => {
    goTo(0);
    load();
  });
  afterEach(() => goTo(0));

  it('closes once, a stored value failing its check showing its problem but holding nothing', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onClose = jest.fn();
    const view = render(<ChainProperties anchorEl={anchor} onClose={onClose} />);
    await frame();
    // The stored description holds a line break: red, with its problem
    expect(
      view.baseElement.querySelector('[data-bm-prop="description"] [aria-invalid="true"]')
    ).not.toBeNull();
    pressOutside();
    await frame();
    await frame();
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    anchor.remove();
  });

  it('counts the name against its cap; the other one-line fields have no count', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const view = render(<ChainProperties anchorEl={anchor} onClose={() => undefined} />);
    await frame();
    const count = (prop: string) =>
      view.baseElement.querySelector(`[data-bm-prop="${prop}"] [data-bm-text-length]`)
        ?.textContent ?? null;
    expect(count('name')).toBe('4 / 64');
    expect(count('description')).toBeNull();
    expect(count('keywords')).toBeNull();
    // A field of several lines counts its characters, with no cap
    expect(count('detail')).toBe('0 ch');
    view.unmount();
    anchor.remove();
  });

  it('counts and checks the name as it is kept, trimmed', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const view = render(<ChainProperties anchorEl={anchor} onClose={() => undefined} />);
    await frame();
    fireEvent.click(
      view.baseElement.querySelector('[data-bm-prop="name"] [role="button"]') as HTMLElement
    );
    const field = await waitFor(() => {
      const f = view.baseElement.querySelector(
        '[data-bm-prop="name"] textarea, [data-bm-prop="name"] input'
      );
      if (!f) throw new Error('the name’s editor');
      return f;
    });
    const count = () =>
      view.baseElement.querySelector('[data-bm-prop="name"] [data-bm-text-length]')?.textContent;
    const invalid = () =>
      view.baseElement.querySelector('[data-bm-prop="name"] [aria-invalid="true"]') !== null;
    // The cap's 64 characters, spaces around them: 64, not 67, and fine
    fireEvent.change(field, { target: { value: `  ${'é'.repeat(64)} ` } });
    expect(count()).toBe('64 / 64');
    expect(invalid()).toBe(false);
    // One more: past the cap, by both
    fireEvent.change(field, { target: { value: `  ${'é'.repeat(65)} ` } });
    expect(count()).toBe('65 / 64');
    expect(invalid()).toBe(true);
    view.unmount();
    anchor.remove();
  });

  it('stays open on an emptied name, its problem shown', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onClose = jest.fn();
    const view = render(<ChainProperties anchorEl={anchor} onClose={onClose} />);
    await frame();
    const name = view.baseElement.querySelector(
      '[data-bm-prop="name"] [role="button"]'
    ) as HTMLElement;
    fireEvent.click(name);
    const field = await waitFor(() => {
      const f = view.baseElement.querySelector(
        '[data-bm-prop="name"] textarea, [data-bm-prop="name"] input'
      );
      if (!f) throw new Error('the name’s editor');
      return f;
    });
    fireEvent.change(field, { target: { value: '' } });
    pressOutside();
    await frame();
    await frame();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      view.baseElement.querySelector('[data-bm-prop="name"] [aria-invalid="true"]')
    ).not.toBeNull();
    expect(useChainsStore.getState().versions[0].card.name).toBe('Pass');
    view.unmount();
    anchor.remove();
  });
});

describe('a drag of a row of the interface', () => {
  const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
  const move = (clientY: number, buttons = 1) =>
    fireEvent.mouseMove(document.body, { clientY, buttons });
  let view: ReturnType<typeof render>;
  let anchor: HTMLElement;
  const rows = () =>
    [...view.baseElement.querySelectorAll<HTMLElement>('[data-bm-order="inputs"] li')].map(
      row => row.dataset.bmOrderRow
    );

  beforeEach(async () => {
    goTo(0);
    load();
    anchor = document.body.appendChild(document.createElement('div'));
    view = render(<ChainProperties anchorEl={anchor} onClose={() => undefined} />);
    await frame();
    // jsdom has no layout: rows of 28 px, one under the other
    view.baseElement
      .querySelectorAll<HTMLElement>('[data-bm-order="inputs"] li')
      .forEach((row, k) => {
        row.getBoundingClientRect = () => new DOMRect(0, k * 28, 200, 28);
      });
    fireEvent.mouseDown(
      view.baseElement.querySelector('[data-bm-order-handle="i1"]') as HTMLElement,
      { button: 0, buttons: 1, clientY: 14 }
    );
  });
  afterEach(() => {
    view.unmount();
    anchor.remove();
    goTo(0);
  });

  it('has a closed hand over the whole page until the release', () => {
    expect(rows()).toEqual(['i1', 'i2']);
    move(42);
    expect(cover()?.style.cursor).toBe('grabbing');
    fireEvent.mouseUp(document.body);
    expect(cover()).toBeNull();
    expect(rows()).toEqual(['i2', 'i1']);
  });

  it('ends at a move without the button, after a release outside the window', () => {
    move(42);
    move(14, 0);
    expect(cover()).toBeNull();
    expect(rows()).toEqual(['i2', 'i1']);
  });
});
