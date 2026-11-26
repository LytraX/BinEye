/**
 * The welcome screen stays reachable on the desktop (task 89 fix 2, a regression of 4.1.0): the
 * app's own routes, layout, sidebar and index controller, launched as the desktop app with a
 * restored document. The launch reopens the Words tool; the sidebar's home button then shows the
 * welcome screen, and it stays. In 4.1.0 every visit to `/` decided the launch again and went
 * straight back to the document. The Words tool and the welcome page are stand-ins: their own
 * content is not what this checks.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { closeDocument, flushSession, openDocument } from '@/words/stores';
import { parseFixture } from '@/words/stores/format-test-utils';
import { resetLaunchDecision } from '@features/index-controller/use-index-controller-handler';
import { AppRoutes } from './app-routes';

// The desktop host: it sets `window.bineye` before the app loads
jest.mock('@utils/system', () => {
  window.bineye = {};
  return { ...jest.requireActual('@utils/system'), isCppBackend: true };
});
jest.mock('@features/tools', () => ({ Words: () => <p>the Words tool</p> }));
// The sidebar's icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/appicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@features/welcome', () => ({ Welcome: () => <p>the welcome screen</p> }));

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  resetLaunchDecision();
});

afterEach(() => {
  closeDocument();
  void flushSession();
  window.bineye = {};
  jest.useRealTimers();
});

const settle = () =>
  act(async () => {
    await jest.runAllTimersAsync();
  });

it('a desktop launch reopens the document; the home button then shows the welcome screen', async () => {
  // The restored session: a document was open when the app last closed
  openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'Example.words.bineye' });

  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <AppRoutes />
    </MemoryRouter>
  );
  await settle();

  expect(screen.getByText('the Words tool')).toBeInTheDocument();
  expect(screen.queryByText('the welcome screen')).not.toBeInTheDocument();

  // The sidebar's home button (`sidebar.tsx`): a link to `/`
  const home = container.querySelector('a.home');
  expect(home).toBeInstanceOf(HTMLAnchorElement);
  fireEvent.click(home as HTMLAnchorElement);
  await settle();

  expect(screen.getByText('the welcome screen')).toBeInTheDocument();
  // Words stays mounted, hidden (a tool kept alive: task 151)
  expect(screen.getByText('the Words tool')).not.toBeVisible();
});
