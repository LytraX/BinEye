/** The documentation's view: its addresses, the contents, the search and what it leaves behind */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import DocsView from '.';

jest.mock('@assets/appicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

beforeAll(() => {
  // jsdom has no layout
  Element.prototype.scrollIntoView = jest.fn();
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

function Place() {
  const { pathname, hash } = useLocation();
  return <output data-testid="place">{pathname + hash}</output>;
}

async function show(address: string) {
  const view = render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/help/*" element={<DocsView />} />
      </Routes>
      <Place />
    </MemoryRouter>
  );
  await screen.findByRole('heading', { level: 1 });
  return view;
}

const place = () => screen.getByTestId('place').textContent;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const tree = () => screen.getByRole('navigation', { name: 'Contents' });
const search = () =>
  within(screen.getByRole('complementary')).getByRole('combobox', {
    name: 'Search the documentation',
  });

const PAGES = '/help/en/reference/bitsmixer/ops';

describe('the addresses', () => {
  it.each(['/help', '/help/'])('%s is the first page', async address => {
    await show(address);
    expect(place()).toBe('/help/en/');
    expect(title()).toBe('Documentation');
  });

  it.each([
    ['windows', 'windows', 'BinEye for Windows'],
    ['windows-install', 'windows', 'BinEye for Windows'],
    ['macos-install', 'macos', 'BinEye for macOS'],
    ['linux', 'linux', 'BinEye for Linux'],
    ['pwa-install', 'pwa', 'BinEye in the Browser'],
    ['vscode', 'vscode', 'BinEye for VS Code'],
  ])('/help/%s leads to the install notes', async (name, page, heading) => {
    await show(`/help/${name}`);
    expect(place()).toBe(`/help/en/install/${page}`);
    expect(title()).toContain(heading);
  });

  it('one without a page says so, with the search', async () => {
    await show('/help/en/atari');
    expect(title()).toBe('Page not found');
    expect(screen.getByText(/no page at \/help\/en\/atari/)).toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    fireEvent.click(screen.getByRole('link', { name: 'First page' }));
    await waitFor(() => expect(title()).toBe('Documentation'));
  });
});

it('the window has the page’s title, and its own again after', async () => {
  document.title = 'BinEye';
  const { unmount } = await show(`${PAGES}/encode`);
  expect(document.title).toBe('Encode - BinEye documentation');
  unmount();
  expect(document.title).toBe('BinEye');
});

it('the contents mark the open page with everything over it unfolded, and fold', async () => {
  await show(`${PAGES}/record/path-set`);
  const marked = within(tree()).getByRole('link', { current: 'page' });
  expect(marked).toHaveTextContent('Set at path');
  fireEvent.click(within(tree()).getByRole('button', { name: 'Fold Records' }));
  expect(within(tree()).queryByRole('link', { name: 'Set at path' })).toBeNull();
  fireEvent.click(within(tree()).getByRole('button', { name: 'Unfold Records' }));
  expect(within(tree()).getByRole('link', { name: 'Set at path' })).toBeInTheDocument();
});

describe('the search', () => {
  const type = async (text: string) => {
    fireEvent.change(search(), { target: { value: text } });
    await screen.findByRole('listbox');
  };
  const marked = () => screen.getByRole('option', { selected: true }).textContent;

  it('opens with /, not while something is typed', async () => {
    await show('/help/en/');
    fireEvent.keyDown(document.body, { key: '/' });
    await waitFor(() => expect(search()).toHaveFocus());
    expect(fireEvent.keyDown(search(), { key: '/' })).toBe(true);
  });

  it('goes through the results with the arrows, and opens the marked one with Enter', async () => {
    await show('/help/en/');
    await type('base64');
    const first = marked();
    fireEvent.keyDown(search(), { key: 'ArrowDown' });
    const second = marked();
    expect(second).not.toBe(first);
    fireEvent.keyDown(search(), { key: 'ArrowUp' });
    expect(marked()).toBe(first);
    fireEvent.keyDown(search(), { key: 'Enter' });
    await waitFor(() => expect(place()).toMatch(/\/encode\/base64-/));
    // The contents are back, with the page opened
    expect(search()).toHaveValue('');
    expect(tree()).toBeInTheDocument();
  });

  it('Escape empties the field, then leaves it for the page', async () => {
    await show('/help/en/');
    act(() => search().focus());
    await type('hex');
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(search()).toHaveValue('');
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('says when nothing is found', async () => {
    await show('/help/en/');
    fireEvent.change(search(), { target: { value: 'qqqq' } });
    expect(await screen.findByText(/Nothing found for “qqqq”/)).toBeInTheDocument();
  });
});
