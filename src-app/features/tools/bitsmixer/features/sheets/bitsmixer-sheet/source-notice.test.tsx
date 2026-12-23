/** The sheet's line about linked files the user has to do something about */
import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import * as links from '@/bitsmixer/features/document/links';
import { SourceNotice } from './source-notice';

const waiting = { state: 'needs-permission' } as SourceRuntime;

it('asks for one linked file, or for several by their number', () => {
  render(<SourceNotice />);
  act(() => useSourceStore.setState({ sources: { a: waiting } }));
  expect(screen.getByRole('status')).toHaveTextContent('A linked file needs your permission');
  act(() => useSourceStore.setState({ sources: { a: waiting, b: waiting } }));
  expect(screen.getByRole('status')).toHaveTextContent('2 linked files need your permission');
});

it('lists the files that need attention, and shows the one clicked on its own sheet', () => {
  const file = (id: string, name: string, state: string): SourceRuntime =>
    ({
      ...{ ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name }, value: null, state },
    }) as SourceRuntime;
  const node = (id: string, source: string) => ({
    ...{ id, type: 'file' as const, kind: 'file' as const, x: 0, y: 0, width: 300, source },
  });
  const viewport = { x: 0, y: 0, zoom: 1 };
  const sheet = (id: string, displayName: string, nodes: object[]) =>
    ({ id, displayName, nodes, edges: [], viewport, hideSpeedNotes: false }) as never;
  const shown = jest.spyOn(sheetFit, 'showNodes');
  render(<SourceNotice />);
  act(() => {
    useSourceStore.setState({
      sources: { a: file('a', 'a.bin', 'missing'), b: file('b', 'b.bin', 'changed') },
    });
    useSheetsStore
      .getState()
      .loadAll(
        [sheet('s1', 'One', [node('n1', 'a')]), sheet('s2', 'Two', [node('n2', 'b')])],
        's1'
      );
  });
  const line = screen.getByRole('button', { name: '2 linked files need attention' });
  fireEvent.click(line);
  const row = screen.getByRole('button', { name: /^b\.bin/ });
  expect(row).toHaveTextContent('Changed on disk · Two');
  const beside = within(row.parentElement as HTMLElement);
  expect(
    beside
      .getAllByRole('button')
      .map(b => b.textContent)
      .slice(1)
  ).toEqual(['Reload']);
  fireEvent.click(row);
  expect(useSheetsStore.getState().activeId).toBe('s2');
  expect(useSheetStore.getState().selected).toEqual(['n2']);
  expect(shown).toHaveBeenCalledWith(['n2']);
  expect(line).toHaveAttribute('aria-expanded', 'false');
});

it('offers one dialog for the files of two links or more, and says how many it found', async () => {
  const file = (id: string, state = 'missing'): SourceRuntime =>
    ({
      ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name: `${id}.bin` },
      ...{ value: null, state },
    }) as SourceRuntime;
  const several = () => screen.queryByRole('button', { name: 'Pick files…' });
  render(<SourceNotice />);
  act(() =>
    useSourceStore.setState({ sources: { a: file('a'), b: file('b', 'changed'), d: file('d') } })
  );
  fireEvent.click(screen.getByRole('button', { name: '3 linked files need attention' }));
  const pick = jest.spyOn(links, 'pickFiles').mockImplementation(() => {
    useSourceStore.getState().patch('a', { state: 'ready' });
    return Promise.resolve({ found: 1 });
  });
  await act(() => {
    fireEvent.click(several() as HTMLElement);
    return Promise.resolve();
  });
  // Only the links that a file can be picked for
  expect(pick).toHaveBeenCalledWith(['a', 'd']);
  expect(screen.getByText('1 of 2 files found')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^a\.bin/ })).toBeNull();
  // One is left to find: its own action does it
  expect(several()).toBeNull();
});

it('says nothing about found files before a pick, or after a cancelled one', async () => {
  const lost = (id: string): SourceRuntime =>
    ({
      ref: { id, kind: 'file', kindVersion: 1, mode: 'linked', name: `${id}.bin` },
      ...{ value: null, state: 'missing' },
    }) as SourceRuntime;
  const said = () => document.querySelector('[data-bm-files-found]');
  render(<SourceNotice />);
  act(() => useSourceStore.setState({ sources: { a: lost('a'), b: lost('b') } }));
  fireEvent.click(screen.getByRole('button', { name: '2 linked files need attention' }));
  expect(said()).toBeEmptyDOMElement();
  const pick = jest.spyOn(links, 'pickFiles').mockResolvedValueOnce(null);
  const press = () =>
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Pick files…' }));
      return Promise.resolve();
    });
  await press();
  expect(said()).toBeEmptyDOMElement();
  pick.mockResolvedValueOnce({ found: 0 });
  await press();
  expect(said()).toHaveTextContent('No matching file');
});
