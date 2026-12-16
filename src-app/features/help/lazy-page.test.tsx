/** A help page whose chunk doesn't load says so in its place, and can be tried again */
import '@i18n';
import { Component, Suspense, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { lazyPage } from './lazy-page';

/** What the app's own error page stands for here */
class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render = () => (this.state.failed ? <p>The app stopped</p> : this.props.children);
}

const show = (load: Parameters<typeof lazyPage>[0]) => {
  const Page = lazyPage(load);
  return render(
    <AppBoundary>
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    </AppBoundary>
  );
};

/** jsdom has no navigation: a reload is its complaint on the console */
const reloading = expect.objectContaining({ type: 'not implemented' });
const { fetch } = globalThis;

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  jest.restoreAllMocks();
  globalThis.fetch = fetch;
});

const failing = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

it('says so in its place, and keeps the app while the server doesn’t answer', async () => {
  const ask = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
  globalThis.fetch = ask;
  show(failing);
  expect(await screen.findByRole('alert')).toHaveTextContent('This page didn’t load.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeEnabled();
  expect(console.error).not.toHaveBeenCalledWith(reloading);
});

it('Try again loads the app again once the server answers', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({});
  show(failing);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(console.error).toHaveBeenCalledWith(reloading));
});

it('a page made ready shows at its first render', async () => {
  const Page = lazyPage(() => Promise.resolve({ default: () => <p>The page</p> }));
  await Page.ready();
  render(<Page />);
  expect(screen.getByText('The page')).toBeInTheDocument();
});

it('an error of the page itself is the app’s', async () => {
  const Broken = () => {
    throw new Error('broken');
  };
  show(() => Promise.resolve({ default: Broken }));
  expect(await screen.findByText('The app stopped')).toBeInTheDocument();
});
