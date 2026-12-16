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

it('the window has the page’s title, description and address, and its own again after', async () => {
  document.title = 'BinEye';
  document.head.insertAdjacentHTML('beforeend', '<meta name="description" content="The app" />');
  const description = () => document.querySelector('meta[name="description"]');
  const canonical = () => document.querySelector('link[rel="canonical"]');
  const { unmount } = await show(`${PAGES}/encode`);
  expect(document.title).toBe('Encode - BinEye documentation');
  expect(description()).not.toHaveAttribute('content', 'The app');
  expect(canonical()).toHaveAttribute('href', `https://bineye.lytrax.io${PAGES}/encode`);
  unmount();
  expect(document.title).toBe('BinEye');
  expect(description()).toHaveAttribute('content', 'The app');
  expect(canonical()).toBeNull();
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

it.each([
  ['Install', 'Windows'],
  ['Nodes', 'Wiring'],
])('the open page’s title folds what is under it in the contents: %s', async (title, inside) => {
  await show('/help/en/reference/shortcuts');
  const link = (name: string) => within(tree()).getByRole('link', { name });
  const isShown = () => within(tree()).queryByRole('link', { name: inside }) !== null;
  // The first press opens the page; the next ones fold and unfold
  fireEvent.click(link(title));
  await waitFor(() => expect(link(title)).toHaveAttribute('aria-current', 'page'));
  expect(isShown()).toBe(true);
  const open = place();
  fireEvent.click(link(title));
  expect(isShown()).toBe(false);
  fireEvent.click(link(title));
  expect(isShown()).toBe(true);
  expect(place()).toBe(open);
});

describe('the focus after a link', () => {
  const main = () => screen.getByRole('main');
  const follow = async (link: HTMLElement, to: string) => {
    act(() => link.focus());
    fireEvent.click(link);
    await waitFor(() => expect(place()).toBe(to));
    expect(main()).toHaveFocus();
  };

  it('is on the page: from a card, the breadcrumb and the contents', async () => {
    await show('/help/en/reference/bitsmixer');
    await follow(within(main()).getByRole('link', { name: /^Encode/ }), `${PAGES}/encode`);
    await follow(within(main()).getByRole('link', { name: 'Operations' }), PAGES.slice(0, -4));
    await follow(within(tree()).getByRole('link', { name: 'Windows' }), '/help/en/install/windows');
  });

  it('stays on a link that goes outside, or opens another tab', async () => {
    await show('/help/en/install/windows');
    const [outside] = within(main()).getAllByRole('link', { name: /Store/ });
    act(() => outside.focus());
    fireEvent.click(outside);
    expect(outside).toHaveFocus();
    const card = within(tree()).getByRole('link', { name: 'Linux' });
    act(() => card.focus());
    // The browser's own way: jsdom has no tabs to open
    window.addEventListener('click', e => e.preventDefault(), { once: true });
    fireEvent.click(card, { ctrlKey: true });
    expect(card).toHaveFocus();
  });
});

describe('the contents over the page, in a narrow window', () => {
  // jsdom draws nothing: whether the button is there says how wide the window is
  let narrow: boolean;
  beforeEach(() => {
    narrow = true;
    jest
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockImplementation(() => (narrow ? [{}] : []) as unknown as DOMRectList);
  });
  afterEach(() => jest.restoreAllMocks());

  const button = () => screen.getByRole('button', { name: 'Contents' });
  const isOpen = () => button().getAttribute('aria-expanded') === 'true';
  const openThem = () => {
    button().focus();
    fireEvent.click(button());
    expect(isOpen()).toBe(true);
  };

  it('close with Escape wherever the focus is, which goes back to the button', async () => {
    await show('/help/en/');
    openThem();
    fireEvent.keyDown(button(), { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(button()).toHaveFocus();
    openThem();
    // Its index loads with the focus
    await act(async () => {
      search().focus();
      await Promise.resolve();
    });
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(button()).toHaveFocus();
  });

  it('close with their own button, and the focus goes back', async () => {
    await show('/help/en/');
    openThem();
    fireEvent.click(screen.getByRole('button', { name: 'Close the contents' }));
    expect(isOpen()).toBe(false);
    expect(button()).toHaveFocus();
  });

  it('close when the page already open is pressed', async () => {
    await show('/help/en/install/linux');
    openThem();
    fireEvent.click(within(tree()).getByRole('link', { current: 'page' }));
    expect(isOpen()).toBe(false);
    expect(button()).toHaveFocus();
  });

  it('are opened by /, and not in a wide window', async () => {
    await show('/help/en/');
    fireEvent.keyDown(document.body, { key: '/' });
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(button(), { key: 'Escape' });
    narrow = false;
    fireEvent.keyDown(document.body, { key: '/' });
    await waitFor(() => expect(search()).toHaveFocus());
    expect(isOpen()).toBe(false);
  });
});

describe('the search', () => {
  const type = async (text: string) => {
    fireEvent.change(search(), { target: { value: text } });
    await screen.findByRole('listbox');
  };
  const marked = () => screen.getByRole('option', { selected: true }).textContent;

  it.each([
    ['ctrl+g', 'Collapse the selection into a chain'],
    ['cmd+g', 'Collapse the selection into a chain'],
    ['undo the last', 'Undo the last change'],
    ['alt+b', 'Bypass the selected nodes'],
    ['embed added', 'Embed added files up to'],
  ])('finds a shortcut or a setting: %s', async (text, title) => {
    await show('/help/en/');
    await type(text);
    expect(marked()).toContain(title);
    fireEvent.keyDown(search(), { key: 'Enter' });
    await waitFor(() => expect(place()).toMatch(/reference\/(shortcuts|settings)#/));
  });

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
