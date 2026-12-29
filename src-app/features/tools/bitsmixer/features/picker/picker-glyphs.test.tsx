import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';
/**
 * The picker's signatures (bitsmixer-ports.md 5): the canvas's port component, inputs
 * pink and outputs blue, always at full strength, a list's outline, each glyph's hover in the
 * port's words. And the canvas's legend, drawn with the same component.
 */
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { MemoryRouter } from 'react-router';
import { fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { portColor } from '@features/node-canvas/ui/connection-dot';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { Picker } from './picker';
import { PortLegend } from '@/bitsmixer/features/sheets/bitsmixer-sheet/port-legend';
import { hoverType } from '@/bitsmixer/features/nodes/port-hover';

void i18n;

jest.mock('@features/node-canvas/picker/ops-sidebar.module.scss', () => ({
  __esModule: true,
  default: new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? key : undefined) }),
}));

jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
}));

// The document's links (reached through the sheet's modules), which Jest doesn't load: not here
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

// What jsdom lacks and the panel's scrollbar uses
beforeAll(() => {
  registerOpTexts();
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  const nothing = () => undefined;
  window.ResizeObserver ??= class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  } as unknown as typeof ResizeObserver;
});

function glyphsOf(container: HTMLElement, entry: string) {
  const e = container.querySelector(`[data-picker-entry="${entry}"]`);
  if (!e) throw new Error(`no entry ${entry}`);
  return [...e.querySelectorAll<HTMLElement>('[data-picker-glyph]')].map(g => {
    const shape = g.querySelector<HTMLElement>('[data-port-glyph]') as HTMLElement;
    return {
      side: g.dataset.pickerGlyph,
      glyph: shape.dataset.portGlyph,
      list: shape.dataset.portStacked !== undefined,
      wired: shape.dataset.portWired !== undefined,
      color: shape.dataset.portColor,
      hover: anchorText(g),
    };
  });
}

describe('the picker’s glyphs', () => {
  it('are the port component: the List input gives a list, outlined', () => {
    const { container } = render(<Picker />);
    expect(glyphsOf(container, 'input.list')).toEqual([
      {
        side: 'out',
        glyph: 'hollowSquare',
        list: true,
        wired: true,
        color: portColor('transmitter'),
        hover: 'A list of texts out.',
      },
    ]);
  });

  it('inputs pink, outputs blue, always at full strength', () => {
    const { container } = render(<Picker />);
    const all = [...container.querySelectorAll<HTMLElement>('[data-picker-entry]')].flatMap(e =>
      glyphsOf(container, e.dataset.pickerEntry as string)
    );
    expect(all.length).toBeGreaterThan(100);
    for (const g of all) {
      expect(g.wired).toBe(true);
      expect(g.color).toBe(portColor(g.side === 'in' ? 'receiver' : 'transmitter'));
      expect(g.hover).not.toBe('');
    }
    // No CSS copy of the shapes is left
    expect(container.querySelector('[class*="hollowSquare"],[class*="framedSquare"]')).toBeNull();
  });

  it('gives a chain and an op the same glyph column and one row-action slot', () => {
    const chain = {
      id: 'ch-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      defVersion: 1,
      hash: 'sha256:example',
      history: [],
      card: { name: 'Byte chain' },
      inputs: [{ port: 'i1', node: 'in' }],
      outputs: [{ port: 'o1', node: 'out' }],
      params: [],
      pair: null,
      sources: [],
      view: { zoom: 1, pan: { x: 0, y: 0 } },
      sheet: {
        nodes: [
          {
            id: 'in',
            type: 'chainInput',
            port: 'i1',
            name: 'In',
            order: 0,
            valueType: 'bytes',
            x: 0,
            y: 0,
          },
          {
            id: 'out',
            type: 'chainOutput',
            port: 'o1',
            name: 'Out',
            order: 0,
            valueType: 'bytes',
            x: 400,
            y: 0,
          },
        ],
        edges: [{ from: { node: 'in', port: 'out' }, to: { node: 'out', port: 'in' } }],
      },
    } as ChainDoc;
    useChainsStore.getState().setVersions({ versions: [chain], bases: {} });
    const view = render(<Picker />);
    try {
      const row = (key: string) => {
        const element = view.container.querySelector(`[data-picker-entry="${key}"]`);
        if (!element) throw new Error(`no picker entry ${key}`);
        return element;
      };
      const op = row('bytes.order.reverse');
      const listed = row(`chain:${chain.id}`);
      const opPorts = op.querySelector('[data-picker-glyph]')?.parentElement;
      const chainPorts = listed.querySelector('[data-picker-glyph]')?.parentElement;
      expect(opPorts?.nextElementSibling).toBe(op.querySelector('[data-picker-pin]'));
      expect(chainPorts?.nextElementSibling).toBe(listed.querySelector('[data-picker-menu]'));
      expect(opPorts?.nextElementSibling).toHaveClass('rowAction');
      expect(chainPorts?.nextElementSibling).toHaveClass('rowAction');
      expect(op.querySelectorAll('button')).toHaveLength(1);
      expect(listed.querySelectorAll('button')).toHaveLength(1);
    } finally {
      view.unmount();
      useChainsStore.getState().reset();
    }
  });

  it('lists get their outline; a type that follows the input says both', () => {
    const { container } = render(<Picker />);
    const split = glyphsOf(container, 'list.split.split');
    expect(split.map(g => [g.side, g.glyph, g.list])).toEqual([
      ['in', 'square', false],
      ['out', 'square', true],
    ]);
    expect(split[1].hover).toBe('A list of bytes or a list of texts out, as what goes in.');
    const join = glyphsOf(container, 'list.join.join');
    expect(join[0].list).toBe(true);
    expect(join[0].hover).toBe('A list of bytes or a list of texts in.');
    const replace = glyphsOf(container, 'text.regex.replace');
    expect(replace.map(g => g.glyph)).toEqual(['square', 'square']);
    expect(replace.map(g => g.hover)).toEqual([
      'Bytes or text in.',
      'Bytes or text out, as what goes in.',
    ]);
    // The Check: any type in (a circle), its outputs named
    expect(glyphsOf(container, 'monitor.check').map(g => [g.glyph, g.hover])).toEqual([
      ['circle', 'Any value in.'],
      ['diamond', 'Passed: true or false out.'],
      ['circle', 'Failures: a number out.'],
    ]);
  });
});

describe('the canvas’s legend', () => {
  it('opens from its button, draws every shape with the port component, closes on Escape', () => {
    const { container } = render(<PortLegend />, { wrapper: MemoryRouter });
    const button = container.querySelector('[data-port-legend-button]') as HTMLElement;
    expect(document.querySelector('[data-port-legend]')).toBeNull();
    fireEvent.click(button);
    const panel = document.querySelector('[data-port-legend]') as HTMLElement;
    expect(panel).not.toBeNull();
    const shapeOf = (sel: string) =>
      [...panel.querySelectorAll<HTMLElement>(`${sel} [data-port-glyph]`)].map(s => ({
        glyph: s.dataset.portGlyph,
        list: s.dataset.portStacked !== undefined,
        wired: s.dataset.portWired !== undefined,
        side: s.dataset.portSide,
      }));
    for (const [type, glyph] of [
      ['bytes', 'square'],
      ['text', 'hollowSquare'],
      ['record', 'framedSquare'],
      ['bool', 'diamond'],
      ['number', 'circle'],
    ]) {
      expect(shapeOf(`[data-legend-row="${type}"]`)).toEqual([
        { glyph, list: false, wired: true, side: 'receiver' },
      ]);
    }
    expect(shapeOf('[data-legend-row="list"]').every(s => s.list)).toBe(true);
    expect(shapeOf('[data-legend-row="free"]').map(s => s.wired)).toEqual([false, false]);
    expect(shapeOf('[data-legend-row="wired"]').map(s => s.wired)).toEqual([true, true]);
    expect(shapeOf('[data-legend-row="in"]')[0].side).toBe('receiver');
    expect(shapeOf('[data-legend-row="out"]')[0].side).toBe('transmitter');
    expect(panel.querySelector('[data-legend-row="converter"]')?.textContent).toContain('UTF-8');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('[data-port-legend]')).toBeNull();
  });

  it('its list row: four shapes outlined, each with its hover in the ports’ words (fix 1)', () => {
    const { container } = render(<PortLegend />, { wrapper: MemoryRouter });
    fireEvent.click(container.querySelector('[data-port-legend-button]') as HTMLElement);
    const row = document.querySelector('[data-legend-row="list"]') as HTMLElement;
    expect(row.textContent).toBe('A list: its item’s shape, outlined');
    const tiles = [...row.querySelectorAll<HTMLElement>('[data-bm-legend-list]')];
    expect(
      tiles.map(t => {
        const s = t.querySelector<HTMLElement>('[data-port-glyph]') as HTMLElement;
        return [t.dataset.bmLegendList, s.dataset.portGlyph, s.dataset.portStacked !== undefined];
      })
    ).toEqual([
      ['bytes', 'square', true],
      ['text', 'hollowSquare', true],
      ['bool', 'diamond', true],
      ['number', 'circle', true],
    ]);
    expect(tiles.map(t => anchorText(t))).toEqual([
      'A list of bytes',
      'A list of texts',
      'A list of true or false',
      'A list of numbers',
    ]);
    // The same words as a port's own hover says for a list
    expect(tiles.map(t => anchorText(t)?.toLowerCase())).toEqual(
      ['bytes', 'text', 'bool', 'number'].map(i => hoverType(`list<${i}>`))
    );
    // The other rows say each type as the hovers do: true or false, not bool
    const types = document.querySelectorAll('[data-port-legend] ul:first-of-type li');
    expect([...types].map(r => r.textContent)).toEqual([
      'bytes',
      'text',
      'a record',
      'an image',
      'true or false',
      'a number, any value',
      'A list: its item’s shape, outlined',
    ]);
  });

  it('closes on a press outside', () => {
    const { container } = render(
      <>
        <PortLegend />
        <div data-outside />
      </>,
      { wrapper: MemoryRouter }
    );
    fireEvent.click(container.querySelector('[data-port-legend-button]') as HTMLElement);
    expect(document.querySelector('[data-port-legend]')).not.toBeNull();
    fireEvent.pointerDown(container.querySelector('[data-outside]') as HTMLElement);
    expect(document.querySelector('[data-port-legend]')).toBeNull();
  });

  it('ends with a link to the tool’s documentation, which closes it', () => {
    const { container } = render(<PortLegend />, { wrapper: MemoryRouter });
    fireEvent.click(container.querySelector('[data-port-legend-button]') as HTMLElement);
    const link = document.querySelector('[data-port-legend]')?.querySelector('a') as HTMLElement;
    expect(link.textContent).toBe('Documentation');
    expect(link.getAttribute('href')).toBe('/help/en/guides/bitsmixer');
    fireEvent.click(link);
    expect(document.querySelector('[data-port-legend]')).toBeNull();
  });
});
