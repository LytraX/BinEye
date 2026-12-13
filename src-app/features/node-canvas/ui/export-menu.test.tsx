/** The shared Export menu: its entries, the scale that keeps it open, and what it says after */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { showSnack } from '@shared/ui/snack';
import { ExportMenu, type ExportMenuProps } from './export-menu';

jest.mock('@i18n', () => ({
  useTranslation: () => ({
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));
jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));

const snack = jest.mocked(showSnack);

function Sheet(props: Partial<ExportMenuProps>) {
  const [scale, setScale] = useState(2);
  return (
    <ExportMenu
      disabled={false}
      pngScale={scale}
      onPngScaleChange={setScale}
      onExport={() => Promise.resolve({ status: 'saved', scale: null })}
      {...props}
    />
  );
}

const button = () => screen.getByRole('button', { name: /ui\.sheetExport\.export/ });
const open = () => fireEvent.click(button());
const choose = async (name: string) => {
  open();
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name }));
    await Promise.resolve();
  });
};

beforeEach(() => snack.mockReset());

it('is disabled with nothing to export', () => {
  render(<Sheet disabled />);
  expect(button()).toBeDisabled();
});

it('keeps the menu open while the scale is chosen, and exports at it', async () => {
  const onExport = jest.fn(() => Promise.resolve({ status: 'saved' as const, scale: 4 }));
  render(<Sheet onExport={onExport} />);
  open();
  const four = screen.getByRole('radio', { name: 'ui.sheetExport.pngScaleOption {"scale":4}' });
  fireEvent.click(four);
  expect(four).toBeChecked();
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name: 'ui.sheetExport.asPng' }));
    await Promise.resolve();
  });
  expect(onExport).toHaveBeenCalledWith('png', 4);
  expect(snack).not.toHaveBeenCalled();
});

it('is busy, and takes no second export, until the file is saved', async () => {
  let done: () => void = () => undefined;
  const onExport = () =>
    new Promise<{ status: 'saved'; scale: null }>(resolve => {
      done = () => resolve({ status: 'saved', scale: null });
    });
  render(<Sheet onExport={onExport} />);
  // A bar too narrow for the word has the icon alone in the button: the spinner takes its place
  const icon = () => button().querySelector('[data-sheet-export-icon]');
  expect(icon()).toBeInTheDocument();
  expect(button()).toHaveAttribute('data-sheet-export', 'ready');
  await choose('ui.sheetExport.asSvg');
  expect(button()).toBeDisabled();
  expect(icon()).toBeNull();
  expect(button()).toHaveAttribute('data-sheet-export', 'busy');
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  await act(async () => {
    done();
    await Promise.resolve();
  });
  await waitFor(() => expect(button()).toBeEnabled());
  expect(icon()).toBeInTheDocument();
});

it('says a smaller scale, and nothing after a cancel', async () => {
  const { unmount } = render(
    <Sheet onExport={() => Promise.resolve({ status: 'saved', scale: 1.5 })} />
  );
  await choose('ui.sheetExport.asPng');
  expect(snack).toHaveBeenCalledWith('ui.sheetExport.pngScaleReduced {"scale":1.5}', {
    variant: 'info',
  });
  unmount();
  snack.mockReset();
  render(<Sheet onExport={() => Promise.resolve({ status: 'cancelled', scale: null })} />);
  await choose('ui.sheetExport.asPng');
  expect(snack).not.toHaveBeenCalled();
});

it('says what failed', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  render(<Sheet onExport={() => Promise.reject(new Error('disk full'))} />);
  await choose('ui.sheetExport.asSvg');
  expect(snack).toHaveBeenCalledWith('ui.sheetExport.failed {"message":"disk full"}', {
    variant: 'error',
  });
  expect(error).toHaveBeenCalledWith('Sheet export failed:', expect.any(Error));
  error.mockRestore();
});
