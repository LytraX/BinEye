/** A covered view: what it says, what Show opens and for how long, and what its Save asks */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { parseDotenv } from '@shared/utils/dotenv';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import type { MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import { monitorSaveBlocked } from '@/bitsmixer/features/save/save-monitor';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { clearSecrets, setSecret, takeSecretsFile } from '@/bitsmixer/stores/secrets';
import { coverAllViews, isViewShown } from './covers';
import { coverable, CoverAgain } from './view-cover';
import { useViewClient } from './view-shows';

const mockEnsure = jest.fn((_options?: unknown) => Promise.resolve({}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: (options?: unknown) => mockEnsure(options) },
}));
jest.mock('@/bitsmixer/features/document/links', () => ({}));

const sheet = useSheetStore.getState;
const secret = (name: string) => sheet().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
const wire = (from: string, to: string, port = MONITOR_IN) =>
  act(() => void sheet().connect({ node: from, port: 'out' }, { node: to, port }));
/** What the engine says is made with which secrets */
const covered = (of: Record<string, string[]>) =>
  act(() =>
    useEngineStore.setState({
      covered: Object.fromEntries(Object.entries(of).map(([id, ids]) => [id, { out: ids }])),
    })
  );

function Fake({ node }: MonitorViewProps<{ id: string }>) {
  const ensureClient = useViewClient();
  useEffect(() => void ensureClient(), [ensureClient]);
  return (
    <div>
      the value of {node.id}
      <CoverAgain />
    </div>
  );
}
const View = coverable(Fake);
const viewOf = (id: string, place: 'node' | 'slot' = 'node') => (
  <View node={{ id }} place={place} size={{ width: 200, height: 100, resizing: false }} />
);
const isShown = (id: string) => screen.queryByText(`the value of ${id}`) !== null;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

let key: string;
let salt: string;
let view: string;

beforeEach(() => {
  sheet().reset();
  useEngineStore.getState().reset();
  clearSecrets();
  coverAllViews();
  mockEnsure.mockClear();
  key = secret('API_KEY');
  salt = secret('SALT');
  view = sheet().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  wire(key, view);
});

it('is the view itself while nothing it brings is covered', () => {
  render(viewOf(view));
  expect(isShown(view)).toBe(true);
  expect(mockEnsure).toHaveBeenCalledWith({ now: undefined, shown: undefined });
});

it('says what the value is made with, and isn’t drawn: nothing asks for the value', () => {
  covered({ [key]: [key] });
  render(viewOf(view));
  expect(screen.getByText('Covered: made with API_KEY')).toBeInTheDocument();
  expect(isShown(view)).toBe(false);
  expect(mockEnsure).not.toHaveBeenCalled();
});

it.each([
  [2, 'Covered: made with API_KEY and SALT'],
  [5, 'Covered: made with API_KEY, SALT and 3 more'],
])('names %i secrets', (count, words) => {
  const more = ['T3', 'T4', 'T5'].map(secret);
  covered({ [key]: [key, salt, ...more].slice(0, count) });
  render(viewOf(view));
  expect(screen.getByText(words)).toBeInTheDocument();
});

it('Show is this view’s alone, asks with the secrets it shows, and Cover again ends it', () => {
  covered({ [key]: [key] });
  const other = sheet().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
  wire(key, other);
  render(viewOf(view));
  render(viewOf(other));
  fireEvent.click(screen.getAllByRole('button', { name: 'Show' })[0]);
  expect(isShown(view)).toBe(true);
  expect(isShown(other)).toBe(false);
  expect(mockEnsure).toHaveBeenCalledWith({ now: undefined, shown: [key] });
  press('Cover again');
  expect(isShown(view)).toBe(false);
});

it('a view wired to something else is covered again, also when it’s wired back', () => {
  covered({ [key]: [key], [salt]: [salt] });
  render(viewOf(view));
  press('Show');
  wire(salt, view);
  expect(isShown(view)).toBe(false);
  expect(screen.getByText('Covered: made with SALT')).toBeInTheDocument();
  wire(key, view);
  expect(isShown(view)).toBe(false);
});

it('a further secret in the same value covers it again; one fewer doesn’t', () => {
  covered({ [key]: [key, salt] });
  render(viewOf(view));
  press('Show');
  covered({ [key]: [key] });
  expect(isShown(view)).toBe(true);
  const third = secret('THIRD');
  covered({ [key]: [key, third] });
  expect(isShown(view)).toBe(false);
});

it('a secret renamed to a free name is the same, also one of two that had the name', () => {
  covered({ [key]: [key] });
  render(viewOf(view));
  press('Show');
  act(() => void nameNode(key, 'TEST_KEY'));
  expect(isShown(view)).toBe(true);
  act(() => void secret('TEST_KEY'));
  expect(isShown(view)).toBe(true);
  act(() => void nameNode(key, 'OWN_KEY'));
  expect(isShown(view)).toBe(true);
});

it('a secret that takes the name of another one is that one, and covers', () => {
  covered({ [key]: [key] });
  render(viewOf(view));
  press('Show');
  act(() => void nameNode(key, 'SALT'));
  expect(isShown(view)).toBe(false);
  expect(isViewShown(view)).toBe(false);
  expect(screen.getByText('Covered: made with SALT')).toBeInTheDocument();
});

it('a secret whose value is the file’s has another value with another name, and covers', () => {
  const file = { name: '.env', path: 'C:\\project\\.env' };
  act(() => takeSecretsFile(file, parseDotenv(new TextEncoder().encode('API_KEY=a\nNEW_KEY=b'))));
  covered({ [key]: [key] });
  render(viewOf(view));
  press('Show');
  act(() => void nameNode(key, 'NEW_KEY'));
  expect(isShown(view)).toBe(false);
  press('Show');
  act(() => setSecret('NEW_KEY', 'typed'));
  act(() => void nameNode(key, 'API_KEY'));
  expect(isShown(view)).toBe(true);
});

it('a new secret with the id of a deleted one covers', () => {
  covered({ [salt]: [salt] });
  wire(salt, view);
  render(viewOf(view));
  press('Show');
  const { nodes } = sheet();
  act(() => useSheetStore.setState({ nodes: nodes.filter(n => n.id !== salt) }));
  act(() =>
    useSheetStore.setState({
      nodes: nodes.map(n => (n.id === salt ? { ...n, name: 'NEW' } : n)),
    })
  );
  expect(isViewShown(view)).toBe(false);
});

it('is covered in a report, with no Show, while the same view shows it elsewhere', () => {
  covered({ [key]: [key] });
  const { unmount } = render(viewOf(view));
  press('Show');
  unmount();
  render(viewOf(view, 'slot'));
  expect(isShown(view)).toBe(false);
  expect(screen.queryByRole('button')).toBeNull();
});

it('stands as (covered) in a picture, also while it shows', () => {
  covered({ [key]: [key] });
  const { container } = render(viewOf(view));
  expect(container.querySelector('[data-export-text="(covered)"]')).toHaveTextContent('Covered');
  press('Show');
  expect(container.querySelector('[data-export-text="(covered)"]')).toHaveTextContent('the value');
});

it('the document’s end covers every view', () => {
  covered({ [key]: [key] });
  render(viewOf(view));
  press('Show');
  act(coverAllViews);
  expect(isShown(view)).toBe(false);
});

it('a Diff, whose file it makes itself, saves none while it’s covered', () => {
  const diff = sheet().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
  wire(key, diff, 'a');
  expect(monitorSaveBlocked(diff)).toBe('noValue');
  covered({ [key]: [key] });
  expect(monitorSaveBlocked(diff)).toBe('covered');
  expect(monitorSaveBlocked(view)).toBeNull();
});
