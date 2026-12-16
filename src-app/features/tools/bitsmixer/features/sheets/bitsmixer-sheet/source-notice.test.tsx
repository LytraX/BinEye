/** The sheet's line about linked files a browser must ask for again */
import '@i18n';
import { act, render, screen } from '@testing-library/react';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { SourceNotice } from './source-notice';

const waiting = { state: 'needs-permission' } as SourceRuntime;

it('asks for one linked file, or for several by their number', () => {
  render(<SourceNotice />);
  act(() => useSourceStore.setState({ sources: { a: waiting } }));
  expect(screen.getByRole('status')).toHaveTextContent('A linked file needs your permission');
  act(() => useSourceStore.setState({ sources: { a: waiting, b: waiting } }));
  expect(screen.getByRole('status')).toHaveTextContent('2 linked files need your permission');
});
