/**
 * The edge's pill and its items (edge-frame.tsx): the helpers and info on an edit box's edge.
 * Every kind takes the edge's shared classes, so Words' number input and every edit box's pill
 * look the same. The stylesheet side is
 * edge-pill-styles.test.ts.
 */
import { createRef } from 'react';
import { render } from '@testing-library/react';
import { EdgeChip, EdgeFrame, EdgePill, EdgeValue } from './edge-frame';
// eslint-disable-next-line no-restricted-imports -- a tool's chip, with the pill on it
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

it('gives a ref the frame’s and the chip’s own element', () => {
  const frame = createRef<HTMLDivElement>();
  const chip = createRef<HTMLButtonElement>();
  const { container } = render(
    <EdgeFrame ref={frame}>
      <EdgeChip ref={chip}>Hex</EdgeChip>
    </EdgeFrame>
  );
  expect(frame.current).toBe(container.firstElementChild);
  expect(chip.current).toBe(container.querySelector('button'));
});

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

  it("makes a choice chip the edge's dropdown only in an edit box's pill", () => {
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
    // In the pill on an edit box's edge: the edge's dropdown item, in the owner's pill
    const shared = render(
      <EdgePill data-shared>
        <ChoiceChip {...props} inPill verbatim />
      </EdgePill>
    ).container;
    const inner = need(shared.querySelector('[data-bm-check-chip="probe"]'), 'inner chip');
    expect(classes(inner)).toEqual(expect.arrayContaining(['chipButton', 'chipVerbatim']));
    expect(inner.querySelector('[data-edge-chevron]')).not.toBeNull();
    expect(inner.parentElement?.hasAttribute('data-shared')).toBe(true);

    // Anywhere else a row's control with its own look: no edge pill, no edge item
    const alone = render(<ChoiceChip {...props} />).container;
    const chip = need(alone.querySelector('[data-bm-check-chip="probe"]'), 'chip');
    expect(chip.getAttribute('aria-haspopup')).toBe('listbox');
    expect(classes(chip)).not.toContain('chipButton');
    expect(alone.querySelector('[data-edge-chevron]')).toBeNull();
    expect(alone.querySelector('.pill')).toBeNull();
  });
});
