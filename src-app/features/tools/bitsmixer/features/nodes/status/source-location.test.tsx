import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { revealPath } from '@/bitsmixer/features/document/reveal';
import { LocationBlock } from './source-location';
import type { SourceLocation } from './source-model';

jest.mock('@/bitsmixer/features/document/reveal', () => ({ revealPath: jest.fn() }));
const reveal = jest.mocked(revealPath);

/** Presses the button and lets its answer arrive */
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });

const at: SourceLocation = {
  name: 'out',
  path: '/work/out',
  size: null,
  loadedAt: null,
  linked: false,
  browser: false,
  canReveal: true,
};

it('a file is shown in its folder, a folder is opened itself', async () => {
  reveal.mockResolvedValue(null);
  const { rerender } = render(<LocationBlock location={at} />);
  await press('Show in folder');
  expect(reveal).toHaveBeenLastCalledWith('/work/out', false);
  rerender(<LocationBlock location={{ ...at, folder: true }} />);
  await press('Open folder');
  expect(reveal).toHaveBeenLastCalledWith('/work/out', true);
  expect(screen.getByRole('button', { name: 'Open folder' })).toBeEnabled();
});

it('a refused folder is a failure, not a question that Allow couldn’t answer', async () => {
  reveal.mockResolvedValue({ kind: 'refused', message: 'only a folder this sheet writes to' });
  render(<LocationBlock location={{ ...at, folder: true }} />);
  await press('Open folder');
  expect(screen.getByText(/only a folder this sheet writes to/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
});

it('a folder picked in the browser has a name and no actions', () => {
  render(
    <LocationBlock
      location={{ ...at, path: null, browser: true, canReveal: false, folder: true }}
    />
  );
  expect(screen.getByText('out')).toBeInTheDocument();
  expect(screen.getByText(/only the folder’s name is known/)).toBeInTheDocument();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});
