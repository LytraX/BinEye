/** What is offered in a row of a table changes nothing until it is taken */
import '@i18n';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { editRows, type RequestRow } from '@shared/tools/bitsmixer/projection/request';
import { headerNames, headerValues } from '@shared/tools/bitsmixer/request-headers';
import { RowsTable } from './rows-table';

const SUGGESTIONS = { names: headerNames, values: headerValues };
let rows: readonly RequestRow[];

function Table({ start }: { start: readonly RequestRow[] }) {
  const [now, setNow] = useState(start);
  rows = now;
  return (
    <RowsTable
      kind="newHeader"
      rows={now}
      edit={change => setNow(was => editRows(was, change))}
      useSecret={null}
      suggestions={SUGGESTIONS}
    />
  );
}

const box = (name: string) => screen.getAllByRole('textbox', { name })[0];
const type = (into: HTMLElement, value: string) => {
  fireEvent.focus(into);
  fireEvent.change(into, { target: { value } });
};
const offered = () => screen.queryAllByRole('option').map(o => o.textContent);

test('Enter takes the name that is marked, and another name is kept as typed', () => {
  render(<Table start={[]} />);
  type(box('New header'), 'cont');
  expect(offered()[0]).toBe('Content-Type');
  expect(rows).toEqual([]);
  fireEvent.keyDown(box('New header'), { key: 'Enter' });
  expect(rows.map(r => r.name)).toEqual(['Content-Type']);
  expect(offered()).toEqual([]);

  type(box('New header'), 'X-Mine');
  expect(offered()).toEqual([]);
  fireEvent.blur(box('New header'));
  expect(rows.map(r => r.name)).toEqual(['Content-Type', 'X-Mine']);
});

test('a value is marked by an arrow alone, and Escape closes only the list', () => {
  render(<Table start={[{ name: 'Accept', value: '' }]} />);
  type(box('Value'), 'text/');
  expect(offered()).toEqual(['text/html', 'text/plain']);
  fireEvent.keyDown(box('Value'), { key: 'Escape' });
  expect(offered()).toEqual([]);
  expect(box('Value')).toHaveValue('text/');
  fireEvent.blur(box('Value'));
  expect(rows).toEqual([{ name: 'Accept', value: 'text/' }]);
});

test('the chevron opens all there is, a second press closes it, and only where there is something', () => {
  const { container } = render(<Table start={[{ name: 'Accept', value: 'text/html' }]} />);
  const chevrons = () => [...container.querySelectorAll('[data-bm-request-offer]')];
  // The two boxes of the row, and the name of the new one: its value has no header yet
  expect(chevrons()).toHaveLength(3);
  const press = (at: number) => {
    fireEvent.mouseDown(chevrons()[at]);
    fireEvent.click(chevrons()[at]);
  };
  press(1);
  expect(box('Value')).toHaveFocus();
  expect(offered()).toEqual(headerValues('Accept'));
  press(1);
  expect(offered()).toEqual([]);
  // Over a list of what was typed it brings all of them
  type(box('Value'), 'text/');
  expect(offered()).toHaveLength(2);
  press(1);
  expect(offered()).toEqual(headerValues('Accept'));
  expect(chevrons().every(one => one.getAttribute('tabindex') === '-1')).toBe(true);
});
