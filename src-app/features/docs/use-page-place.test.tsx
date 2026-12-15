/** Where a page is scrolled to as it opens, over the tab's history as a browser keeps it */
import { useRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router';
import { usePagePlace } from './use-page-place';

function Page() {
  const scroller = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  usePagePlace(scroller, pathname);
  return (
    <div ref={scroller} data-testid="page">
      <h2 id="outputs">Outputs</h2>
    </div>
  );
}

/** The app as a load of the tab's present address starts it; the reader's place, and how it ends */
function load() {
  const { getByTestId, unmount } = render(
    <BrowserRouter>
      <Page />
    </BrowserRouter>
  );
  const page = () => getByTestId('page');
  return {
    top: () => page().scrollTop,
    read: (top: number) => {
      page().scrollTop = top;
      page().dispatchEvent(new Event('scroll'));
    },
    unmount,
  };
}

const scrolledTo: string[] = [];

beforeEach(() => {
  sessionStorage.clear();
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.id);
  };
});

/** An address typed in the same tab: an entry of its own, with no state */
const typeAddress = (address: string) => history.pushState(null, '', address);

it('a directly opened address starts at its heading, or at the top', () => {
  typeAddress('/help/en/a');
  const first = load();
  first.read(500);
  first.unmount();

  typeAddress('/help/en/a#outputs');
  const second = load();
  expect(scrolledTo).toEqual(['outputs']);
  second.unmount();

  typeAddress('/help/en/a');
  expect(load().top()).toBe(0);
});

it('a reload keeps the place', () => {
  typeAddress('/help/en/a#outputs');
  const first = load();
  first.read(500);
  first.unmount();
  scrolledTo.length = 0;
  expect(load().top()).toBe(500);
  expect(scrolledTo).toEqual([]);
});

it('Back keeps the place of each entry, two of one address too', async () => {
  typeAddress('/help/en/a');
  const first = load();
  first.read(500);
  first.unmount();
  typeAddress('/help/en/a#outputs');
  const second = load();
  second.read(900);
  act(() => history.back());
  await waitFor(() => expect(second.top()).toBe(500));
});

it('a hash that can’t be read is no heading', () => {
  typeAddress('/help/en/a#100%');
  expect(load().top()).toBe(0);
  expect(scrolledTo).toEqual([]);
});
