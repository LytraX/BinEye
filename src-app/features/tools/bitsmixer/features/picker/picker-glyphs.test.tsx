/**
 * The picker's signatures (task 138; bitsmixer-ports.md 5): the canvas's port component, inputs
 * pink and outputs blue, always at full strength, a list's outline, each glyph's hover in the
 * port's words. And the canvas's legend, drawn with the same component.
 */
import { fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { portColor } from '@features/node-canvas/ui/connection-dot';
import { registerOpTexts } from '@/bitsmixer/engine/ops';
import { Picker } from './picker';
import { PortLegend } from '@/bitsmixer/features/sheets/bitsmixer-sheet/port-legend';

void i18n;

jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
}));

// The document's links (reached through the sheet's modules), which Jest doesn't load: not here
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({ SourceStatus: () => null }));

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
      hover: g.title,
    };
  });
}

describe('the picker’s glyphs (task 138)', () => {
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

describe('the canvas’s legend (task 138)', () => {
  it('opens from its button, draws every shape with the port component, closes on Escape', () => {
    const { container } = render(<PortLegend />);
    const button = container.querySelector('[data-bm-port-legend-button]') as HTMLElement;
    expect(document.querySelector('[data-bm-port-legend]')).toBeNull();
    fireEvent.click(button);
    const panel = document.querySelector('[data-bm-port-legend]') as HTMLElement;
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
      expect(shapeOf(`[data-bm-legend-type="${type}"]`)).toEqual([
        { glyph, list: false, wired: true, side: 'receiver' },
      ]);
    }
    expect(shapeOf('[data-bm-legend-type="list"]')[0].list).toBe(true);
    expect(shapeOf('[data-bm-legend-state="free"]').map(s => s.wired)).toEqual([false, false]);
    expect(shapeOf('[data-bm-legend-state="wired"]').map(s => s.wired)).toEqual([true, true]);
    expect(shapeOf('[data-bm-legend-side="in"]')[0].side).toBe('receiver');
    expect(shapeOf('[data-bm-legend-side="out"]')[0].side).toBe('transmitter');
    expect(panel.querySelector('[data-bm-legend-converter]')?.textContent).toContain('UTF-8');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('[data-bm-port-legend]')).toBeNull();
  });

  it('closes on a press outside', () => {
    const { container } = render(
      <>
        <PortLegend />
        <div data-outside />
      </>
    );
    fireEvent.click(container.querySelector('[data-bm-port-legend-button]') as HTMLElement);
    expect(document.querySelector('[data-bm-port-legend]')).not.toBeNull();
    fireEvent.pointerDown(container.querySelector('[data-outside]') as HTMLElement);
    expect(document.querySelector('[data-bm-port-legend]')).toBeNull();
  });
});
