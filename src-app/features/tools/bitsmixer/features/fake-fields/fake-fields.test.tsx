import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  readFakeFields,
  writeFakeFields,
  type FakeField,
} from '@shared/tools/bitsmixer/projection/fake-fields';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { FakeFields } from './fake-fields';
import { useState } from 'react';

const FIELDS: FakeField[] = [
  { id: 1, name: 'id', kind: 'row', settings: {} },
  { id: 5, name: 'price', kind: 'number', settings: { to: 9 } },
  { id: 6, name: 'plan', kind: 'oneOf', settings: { items: ['free', 'pro'] } },
];
let written = '';
beforeAll(registerOpTexts);

function Harness({ text = writeFakeFields(FIELDS), disabled = false }) {
  const [value, setValue] = useState(text);
  written = value;
  return (
    <FakeFields nodeId="n" value={value} label="Fields" disabled={disabled} onChange={setValue} />
  );
}
const fields = () => readFakeFields(written) ?? [];
const row = (id: number) => {
  const el = document.querySelector<HTMLElement>(`[data-bm-fake-field="${id}"]`);
  if (!el) throw new Error(`no row ${id}`);
  return within(el);
};
const type = (id: number, label: string, text: string) => {
  const input = row(id).getByRole('textbox', { name: label });
  act(() => input.focus());
  fireEvent.change(input, { target: { value: text } });
  act(() => input.blur());
};

afterEach(() => act(() => useEngineStore.setState({ results: {}, status: {} })));

test('a name and a setting are written as they are typed', () => {
  render(<Harness />);
  type(5, 'Name', 'cost');
  type(5, 'To', '99.90');
  type(6, 'Values', 'a\nb\n');
  type(1, 'Empty %', 'x');
  expect(fields()).toEqual([
    { ...FIELDS[0], settings: { empty: 'x' } },
    { ...FIELDS[1], name: 'cost', settings: { to: '99.90' } },
    { ...FIELDS[2], settings: { items: ['a', 'b'] } },
  ]);
});

test('a field added from the list has its name ready to be typed over', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: /Add a field/ }));
  fireEvent.click(screen.getByRole('option', { name: 'City' }));
  expect(fields().at(-1)).toEqual({ id: 7, name: 'city', kind: 'city', settings: {} });
  const name = row(7).getByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
  expect(document.activeElement).toBe(name);
  expect([name.selectionStart, name.selectionEnd]).toEqual([0, 'city'.length]);
});

test('the menu of a row copies it and takes it away', () => {
  render(<Harness />);
  fireEvent.click(row(5).getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
  expect(fields().map(f => f.name)).toEqual(['id', 'price', 'price 2', 'plan']);
  fireEvent.click(row(5).getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  expect(fields().map(f => f.id)).toEqual([1, 7, 6]);
});

test('what the engine refuses is said at its field alone', () => {
  render(<Harness />);
  const error = {
    key: 'generate.fake.data.errors.listEmpty',
    values: { fieldRef: '6', fieldName: 'plan' },
  };
  act(() => useEngineStore.setState({ status: { n: { state: 'error', error } } }));
  const sentence = 'plan: write at least one value to choose from';
  expect(row(6).getByText(sentence)).toBeTruthy();
  expect(screen.getAllByText(sentence)).toHaveLength(1);
});

test('the options of a password are in a popover, and only those that differ are written', () => {
  render(
    <Harness text={writeFakeFields([{ id: 3, name: 'p', kind: 'password', settings: {} }])} />
  );
  const settings = () => fields()[0].settings;
  fireEvent.click(row(3).getByRole('button', { name: '16 characters' }));
  const options = within(screen.getByRole('dialog', { name: 'Password options' }));
  expect(options.queryByText(/bits/)).toBeNull();
  fireEvent.click(options.getByRole('switch', { name: 'Symbols' }));
  expect(settings()).toEqual({ symbols: false });
  fireEvent.click(options.getByRole('switch', { name: 'Symbols' }));
  expect(settings()).toEqual({});
  fireEvent.click(options.getByRole('radio', { name: 'Words' }));
  expect(settings()).toEqual({ of: 'words' });
  expect(row(3).getByRole('button', { name: '7 words' })).toBeTruthy();
});

test('fields it can not show are text to put right', () => {
  render(<Harness text='{"fakeVersion":2}' />);
  expect(document.querySelector('[data-bm-fake-fields]')).toBeNull();
  expect(screen.getByText(/fakeVersion/)).toBeTruthy();
});

test('nothing can be changed where the fields are given from outside', () => {
  render(<Harness disabled />);
  expect(screen.queryByRole('button', { name: /Add a field/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  expect(row(1).getByRole('textbox', { name: 'Name' })).toHaveProperty('readOnly', true);
});
