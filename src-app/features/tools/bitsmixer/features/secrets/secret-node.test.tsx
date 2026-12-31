/** The Secret node: what is typed stays in its field until it's confirmed, and is never drawn after */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { SecretForm } from '@shared/tools/bitsmixer/projection/secret';
import type { SecretNode as SecretNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import type { NodeMenuItem } from '@/bitsmixer/features/nodes/node-menu';
import { clearSecrets, secretOf, setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { SecretNode } from './secret-node';

let mockMenu: readonly NodeMenuItem[] | undefined;
jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: (props: { children: ReactNode; menuItems?: readonly NodeMenuItem[] }) => {
    mockMenu = props.menuItems;
    return props.children;
  },
}));
jest.mock('@/bitsmixer/features/nodes/result-strip', () => ({ ResultStrip: () => null }));
const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));

const VALUE = 'zq#7Vk';

const secret = (form: SecretForm, name = 'API_KEY'): SecretNodeModel => ({
  id: name,
  kind: 'secret',
  x: 0,
  y: 0,
  name,
  form,
});
const nodeOf = (form: SecretForm, name?: string) => (
  <SecretNode {...({ node: secret(form, name) } as BmNodeProps<SecretNodeModel>)} />
);
const show = (form: SecretForm = 'text') => render(nodeOf(form));
const editor = () => screen.getByRole('textbox', { name: 'The value of API_KEY' });
const type = (text: string) => {
  if (!screen.queryByRole('textbox'))
    fireEvent.click(screen.getByLabelText('The value of API_KEY'));
  fireEvent.change(editor(), { target: { value: text } });
};
const press = (key: string) => fireEvent.keyDown(editor(), { key });
const choose = (label: string) =>
  act(() => mockMenu?.find(item => item.label === label)?.onAction());

beforeEach(() => {
  clearSecrets();
  const sheet = {
    id: 'sheet-1',
    displayName: '',
    nodes: [secret('text'), secret('text', 'OTHER')],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    hideSpeedNotes: false,
    frames: [],
  };
  useSheetsStore.getState().loadAll([sheet], sheet.id);
  mockAsk.mockReset();
});

it('takes the value on Enter, and then shows a row of dots of one length', () => {
  const { container } = show();
  expect(mockMenu).toBeUndefined();
  type(VALUE);
  expect(secretOf('API_KEY')).toBeUndefined();
  press('Enter');
  expect(secretOf('API_KEY')).toBe(VALUE);
  const row = screen.getByRole('img', { name: 'API_KEY has a value' }).textContent;
  act(() => setSecret('API_KEY', VALUE.repeat(20)));
  expect(screen.getByRole('img').textContent).toBe(row);
  expect(container.innerHTML).not.toContain(VALUE);
});

it('gives a copy only of what the eye shows', () => {
  show();
  type(VALUE);
  expect(fireEvent.copy(editor())).toBe(false);
  expect(fireEvent.cut(editor())).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Show the value' }));
  expect(fireEvent.copy(editor())).toBe(true);
  // Typed again another time, it starts covered
  press('Escape');
  type(VALUE);
  expect(screen.getByRole('button', { name: 'Show the value' })).toBeInTheDocument();
});

it.each([
  ['hex', /isn’t hex/],
  ['base64', /isn’t Base64/],
] as const)('text that isn’t %s is said without the text, and not taken', (form, words) => {
  const { container } = show(form);
  type(VALUE);
  press('Enter');
  expect(screen.getByRole('alert')).toHaveTextContent(words);
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(container.innerHTML).not.toContain(VALUE);
});

it('takes a held value once the form is one it is right in', () => {
  const { rerender } = show('hex');
  type(VALUE);
  press('Enter');
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t hex/);
  rerender(nodeOf('base64'));
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t Base64/);
  expect(secretOf('API_KEY')).toBeUndefined();
  rerender(nodeOf('text'));
  expect(secretOf('API_KEY')).toBe(VALUE);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('img', { name: 'API_KEY has a value' })).toBeInTheDocument();
});

it('takes it in place of the old one under Change…, too', () => {
  setSecret('API_KEY', '00ff');
  const { rerender } = show('hex');
  choose('Change…');
  type('+/+/');
  press('Enter');
  expect(secretOf('API_KEY')).toBe('00ff');
  rerender(nodeOf('base64'));
  expect(secretOf('API_KEY')).toBe('+/+/');
  expect(screen.getByRole('img', { name: 'API_KEY has a value' })).toBeInTheDocument();
});

it('says when a value that is set isn’t in the form chosen after it', () => {
  setSecret('API_KEY', VALUE);
  const { rerender } = show();
  expect(screen.queryByRole('alert')).toBeNull();
  rerender(nodeOf('hex'));
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t hex/);
});

it('Change… asks for a new value, and keeps the old one until there is one', () => {
  setSecret('API_KEY', VALUE);
  show();
  choose('Change…');
  type('other');
  press('Escape');
  expect(secretOf('API_KEY')).toBe(VALUE);
  expect(screen.getByRole('img')).toBeInTheDocument();
  choose('Change…');
  type('other');
  press('Enter');
  expect(secretOf('API_KEY')).toBe('other');
});

it('Forget… asks first', async () => {
  const forget = () => act(() => Promise.resolve(choose('Forget…')));
  setSecret('API_KEY', VALUE);
  show();
  mockAsk.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
  await forget();
  expect(secretOf('API_KEY')).toBe(VALUE);
  await forget();
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(screen.getByLabelText('The value of API_KEY')).toBeInTheDocument();
});

it('is a field whose text no browser keeps', () => {
  show();
  fireEvent.click(screen.getByLabelText('The value of API_KEY'));
  expect(editor()).toHaveAttribute('autocomplete', 'one-time-code');
  expect(editor().closest('form')).toHaveAttribute('autocomplete', 'off');
});

it('a picture has nothing of what is being typed', () => {
  const { container } = show();
  type(VALUE);
  const stand = editor().closest('[data-export-text]');
  expect(stand).toHaveAttribute('data-export-text', 'Type or paste the value');
  expect(container.querySelectorAll('textarea')).toHaveLength(1);
});
