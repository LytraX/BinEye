/**
 * The calculator's legend of the ports: what each shape carries, a free and a wired port, the two
 * sides and an invalid port, drawn by the canvas's own port component.
 */
import { MemoryRouter } from 'react-router';
import { fireEvent, render } from '@testing-library/react';
import { themeCssColor } from '@shared/theme/theme';
import { CalculatorPortLegend } from './calculator-port-legend';

it('has a row for each thing a port says', () => {
  const { container } = render(<CalculatorPortLegend />, { wrapper: MemoryRouter });
  const button = container.querySelector('[data-port-legend-button]') as HTMLElement;
  expect(button.getAttribute('aria-label')).toBe('What the ports mean');
  fireEvent.click(button);
  const panel = document.querySelector('[data-port-legend]') as HTMLElement;
  const rows = [...panel.querySelectorAll<HTMLElement>('[data-legend-row]')].map(row => [
    row.dataset.legendRow,
    ...[...row.querySelectorAll<HTMLElement>('[data-port-glyph]')].map(shape =>
      [
        shape.dataset.portGlyph,
        shape.dataset.portSide,
        shape.dataset.portWired === undefined ? 'free' : 'wired',
      ].join(' ')
    ),
  ]);
  expect(rows).toEqual([
    ['number', 'circle receiver wired'],
    ['bit', 'diamond receiver wired'],
    ['mapper', 'square receiver wired'],
    ['free', 'circle receiver free', 'diamond receiver free'],
    ['wired', 'circle receiver wired', 'diamond receiver wired'],
    ['in', 'circle receiver wired'],
    ['out', 'circle transmitter wired'],
    ['invalid', 'circle receiver wired'],
  ]);
  const invalid = panel.querySelector<HTMLElement>('[data-legend-row="invalid"] [data-port-glyph]');
  expect(invalid?.dataset.portColor).toBe(themeCssColor('nodeCanvas.connections.invalid'));
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(document.querySelector('[data-port-legend]')).toBeNull();
});
