/**
 * The edge's pill and its items (edge-frame.tsx): every kind takes the edge's shared classes, so
 * Words' number input and every BitsMixer pill look the same. The stylesheet side is
 * edge-pill-styles.test.ts.
 */
import { render } from '@testing-library/react';
import { EdgeChip, EdgePill, EdgeValue } from './edge-frame';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';

// Each class name is its own key, so the test sees which of the edge's classes an element has
jest.mock('./edge-frame.module.scss', () => ({
  __esModule: true,
  default: new Proxy({}, { get: (_, key) => (typeof key === 'string' ? key : undefined) }),
}));

function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`No ${what}`);
  return value;
}

const classes = (e: Element | null) => (e ? [...e.classList] : []);

describe('the edge pill', () => {
  it('gives each kind of item the shared classes', () => {
    const { container } = render(
      <EdgePill>
        <EdgeValue data-kind="value">5 B</EdgeValue>
        <EdgeChip data-kind="choice">Hex</EdgeChip>
        <EdgeChip data-kind="chosen" active>
          Text
        </EdgeChip>
        <EdgeChip data-kind="dropdown" dropdown verbatim>
          UTF-8
        </EdgeChip>
        <EdgeChip data-kind="unavailable" unavailable>
          Lines
        </EdgeChip>
        <EdgeChip data-kind="disabled" disabled>
          Off
        </EdgeChip>
      </EdgePill>
    );
    const kind = (k: string) => need(container.querySelector(`[data-kind="${k}"]`), k);
    const pill = need(kind('value').parentElement, 'pill');
    expect(classes(pill)).toEqual(['pill']);
    expect(classes(pill.parentElement)).toEqual(['row']);

    expect(classes(kind('value'))).toEqual(['chipValue']);
    expect(classes(kind('choice'))).toEqual(['chipButton']);
    expect(classes(kind('chosen'))).toEqual(['chipButton', 'chipActive']);
    expect(classes(kind('dropdown'))).toEqual(['chipButton', 'chipVerbatim']);
    expect(kind('dropdown').getAttribute('aria-haspopup')).toBe('listbox');
    const chevron = need(kind('dropdown').querySelector('[data-edge-chevron]'), 'chevron');
    expect(classes(chevron)).toEqual(['chevron']);
    expect(chevron.textContent).toBe('▾');
    expect(classes(kind('unavailable'))).toEqual(['chipButton']);
    expect(kind('unavailable').getAttribute('aria-disabled')).toBe('true');
    expect(classes(kind('disabled'))).toEqual(['chipButton']);
    expect((kind('disabled') as HTMLButtonElement).disabled).toBe(true);
    // Only a dropdown has the chevron
    expect(container.querySelectorAll('[data-edge-chevron]')).toHaveLength(1);
  });

  it('is the same pill inline, in a row of its own', () => {
    const { container } = render(
      <EdgePill inline className="mine">
        <EdgeChip>Object</EdgeChip>
      </EdgePill>
    );
    const pill = need(container.firstElementChild, 'pill');
    expect(pill.tagName).toBe('SPAN');
    expect(classes(pill)).toEqual(['pill', 'pillInline', 'mine']);
  });

  it("makes BitsMixer's choice chip an edge dropdown in an edge pill", () => {
    const props = {
      label: 'None',
      choices: [
        { value: 'none', label: 'None' },
        { value: 'json', label: 'JSON' },
      ],
      current: 'none',
      data: 'probe',
      onPick: jest.fn(),
    } as const;
    const alone = render(<ChoiceChip {...props} />).container;
    const chip = need(alone.querySelector('[data-bm-check-chip="probe"]'), 'chip');
    expect(classes(chip)).toContain('chipButton');
    expect(chip.getAttribute('aria-haspopup')).toBe('listbox');
    expect(chip.querySelector('[data-edge-chevron]')).not.toBeNull();
    expect(classes(chip.parentElement)).toEqual(['pill', 'pillInline']);

    // In a pill of several: no pill of its own
    const shared = render(
      <EdgePill inline data-shared>
        <ChoiceChip {...props} inPill />
      </EdgePill>
    ).container;
    const inner = need(shared.querySelector('[data-bm-check-chip="probe"]'), 'inner chip');
    expect(inner.parentElement?.hasAttribute('data-shared')).toBe(true);
  });
});
