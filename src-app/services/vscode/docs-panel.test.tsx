/**
 * The documentation's panel in VS Code: it says where its history is, follows the extension's
 * commands and the mouse's buttons, and keeps its page over a reload. In an editor the same links
 * and the node's menu ask for the panel.
 */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router';
import { markdownLinkRenderer } from '@ui/markdown-links';
import { hostStorage } from '@utils/store/host-storage';
import { DocsPanel, docsPanelStart } from './docs-panel';

const mockPost = jest.fn<undefined, [unknown]>();
const mockSystem = { docs: true };
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
  get isVSCodeDocs() {
    return mockSystem.docs;
  },
  vscodeApi: { postMessage: (message: unknown) => mockPost(message) },
}));
jest.mock('@utils/store/host-storage', () => {
  const kept = new Map<string, string>();
  return {
    ...jest.requireActual<object>('@utils/store/host-storage'),
    hostStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  };
});

const HOME = '/help/en/';
const PAGE = '/help/en/guides/words';

function Where() {
  const { pathname, hash } = useLocation();
  return <p data-testid="where">{pathname + hash}</p>;
}

const show = (start = HOME) =>
  render(
    <MemoryRouter initialEntries={[start]}>
      <DocsPanel />
      <Where />
      <Link to={PAGE}>page</Link>
      <Link to={`${PAGE}#bits`}>part</Link>
      <Link to="/settings">settings</Link>
    </MemoryRouter>
  );

const where = () => screen.getByTestId('where').textContent;
const place = () =>
  mockPost.mock.calls
    .map(([message]) => message as { type: string })
    .filter(({ type }) => type === 'bineye.docs.place')
    .at(-1);
const say = (data: unknown) =>
  act(() => void window.dispatchEvent(new MessageEvent('message', { data })));

beforeEach(() => {
  mockPost.mockClear();
  mockSystem.docs = true;
  hostStorage.removeItem('bineye.documentation.address');
  document.head.innerHTML = '';
});

it('says at its start, and after each move, where it can go', () => {
  show();
  expect(place()).toEqual({ type: 'bineye.docs.place', back: false, forward: false });
  fireEvent.click(screen.getByText('page'));
  fireEvent.click(screen.getByText('part'));
  expect(place()).toMatchObject({ back: true, forward: false });
  say({ type: 'bineye.docs.go', delta: -1 });
  expect(where()).toBe(PAGE);
  expect(place()).toMatchObject({ back: true, forward: true });
  say({ type: 'bineye.docs.go', delta: -1 });
  say({ type: 'bineye.docs.go', delta: -1 });
  expect(where()).toBe(HOME);
  expect(place()).toMatchObject({ back: false, forward: true });
  // Another page from here drops those after it
  say({ type: 'bineye.docs.show', address: '/help/en/guides/bitsmixer' });
  expect(place()).toMatchObject({ back: true, forward: false });
});

it("goes back and forward with the mouse's buttons", () => {
  show();
  fireEvent.click(screen.getByText('page'));
  fireEvent.mouseUp(window, { button: 3 });
  expect(where()).toBe(HOME);
  fireEvent.mouseUp(window, { button: 4 });
  expect(where()).toBe(PAGE);
});

it('shows a page asked for once, and only one of the documentation', () => {
  show();
  say({ type: 'bineye.docs.show', address: PAGE });
  const moves = mockPost.mock.calls.length;
  say({ type: 'bineye.docs.show', address: PAGE });
  say({ type: 'bineye.docs.show', address: '/tools/words' });
  expect(where()).toBe(PAGE);
  expect(mockPost.mock.calls).toHaveLength(moves);
});

it("opens BinEye's settings in VS Code, and a link with Ctrl in the panel", () => {
  show();
  fireEvent.click(screen.getByText('settings'));
  expect(where()).toBe(HOME);
  expect(mockPost).toHaveBeenLastCalledWith({ type: 'bineye.docs.settings' });
  fireEvent.click(screen.getByText('page'), { ctrlKey: true });
  expect(where()).toBe(PAGE);
});

it('starts where it was, else at the page it was opened for, else at the first', () => {
  expect(docsPanelStart()).toBe('/help');
  document.head.innerHTML = `<meta name="bineye-docs-address" content="${PAGE}">`;
  expect(docsPanelStart()).toBe(PAGE);
  show(`${PAGE}#bits`);
  expect(docsPanelStart()).toBe(`${PAGE}#bits`);
});

it("an editor's link to the documentation asks for the panel, and stays in the editor", () => {
  mockSystem.docs = false;
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <Where />
      {markdownLinkRenderer.link(PAGE, 'guide')}
    </MemoryRouter>
  );
  fireEvent.click(screen.getByText('guide'));
  expect(where()).toBe('/tools/words');
  expect(mockPost).toHaveBeenCalledWith({ type: 'bineye.docs.open', address: PAGE });
});
