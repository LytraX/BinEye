/** The app's start over a page of the documentation that the server sent with its text */
import { STATIC_PAGE_ATTRIBUTE } from '@shared/docs/static-page';
import { startsOverPage } from '@ui/start-loader/start-status';
import pkg from '@root/package.json';
import { presentPlaceKey, readPlace } from '@features/docs/page-place';
import { staticPageIn, takeOverStaticPage } from './static-start';

const mockReady = jest.fn<Promise<void>, [string]>();
jest.mock('./documentation', () => ({ readyDocPage: (address: string) => mockReady(address) }));

const PAGE = '/help/en/install';

function root(address?: string) {
  const element = document.createElement('div');
  if (address) element.setAttribute(STATIC_PAGE_ATTRIBUTE, address);
  element.innerHTML = '<main data-docs-page><h1>Install</h1></main>';
  document.body.replaceChildren(element);
  return element;
}

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', PAGE);
  document.title = 'Install - BinEye documentation';
});

it('the page in the element is the address’s own, with or without a slash at its end', () => {
  expect(staticPageIn(root(PAGE))).toBe(PAGE);
  history.replaceState(null, '', `${PAGE}/`);
  expect(staticPageIn(root(PAGE))).toBe(PAGE);
  expect(staticPageIn(root())).toBeNull();
  history.replaceState(null, '', '/tools/words');
  expect(staticPageIn(root(PAGE))).toBeNull();
});

it('a part that doesn’t load leaves the page as it is', async () => {
  mockReady.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(takeOverStaticPage(root(PAGE), PAGE)).rejects.toThrow('Failed to fetch');
  expect(startsOverPage()).toBe(false);
  expect(document.title).toBe('Install - BinEye documentation');
});

it('the app goes on from the reader’s place, with its own title behind the page’s', async () => {
  mockReady.mockResolvedValueOnce();
  const element = root(PAGE);
  (element.firstElementChild as HTMLElement).scrollTop = 120;
  await takeOverStaticPage(element, PAGE);
  expect(mockReady).toHaveBeenLastCalledWith(PAGE);
  expect(startsOverPage()).toBe(true);
  expect(document.title).toBe(pkg.displayName);
  expect(readPlace(presentPlaceKey(PAGE))).toBe(120);
});
