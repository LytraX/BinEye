import '@i18n';
import { render, screen } from '@testing-library/react';
import { AppErrorBoundary } from './app-error-boundary';

const Stops = () => {
  throw new Error('It stops');
};

beforeEach(() => void jest.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  jest.restoreAllMocks();
  history.replaceState(null, '', '/');
});

it.each([
  ['/tools/bitsmixer', 'Unsaved work is kept.'],
  ['/', 'Unsaved work is kept.'],
  ['/tools/words', 'The current session is kept as a backup.'],
])('says at %s what becomes of the work', (path, text) => {
  history.replaceState(null, '', path);
  render(
    <AppErrorBoundary onStartEmpty={jest.fn()}>
      <Stops />
    </AppErrorBoundary>
  );
  expect(screen.getByRole('alert')).toHaveTextContent(text);
});
