/** Which pane of the sidebar's window each pin is in, on this device */
import { createPanePlacesStore, PANE_PLACES, placesOf, usePanePlaces } from './pane-places';

const { key } = PANE_PLACES;
const stored = () =>
  (JSON.parse(localStorage.getItem(key) ?? '{}') as { sheets?: Record<string, unknown> }).sheets;

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  localStorage.clear();
  usePanePlaces.setState({ sheets: {} });
});
afterEach(() => jest.useRealTimers());

it('keeps a sheet’s by its document, and nothing for a sheet all in the first pane', () => {
  const { setPlaces } = usePanePlaces.getState();
  setPlaces('doc', 'sheet-1', { a: 2 });
  setPlaces('doc', 'sheet-2', {});
  setPlaces('other', 'sheet-1', { a: 3 });
  jest.advanceTimersByTime(100);
  expect(placesOf('doc', 'sheet-1')).toEqual({ a: 2 });
  expect(placesOf('other', 'sheet-1')).toEqual({ a: 3 });
  expect(placesOf('doc', 'sheet-2')).toEqual({});
  expect(Object.keys(stored() ?? {})).toEqual(['doc sheet-1', 'other sheet-1']);

  setPlaces('doc', 'sheet-1', {});
  jest.advanceTimersByTime(100);
  expect(Object.keys(stored() ?? {})).toEqual(['other sheet-1']);
});

it('changes every sheet’s, and leaves out those with none after it', () => {
  const { setPlaces, changePlaces } = usePanePlaces.getState();
  setPlaces('doc', 'sheet-1', { a: 2, b: 3 });
  setPlaces('doc', 'sheet-2', { a: 2 });
  changePlaces(places => Object.fromEntries(Object.entries(places).filter(([, n]) => n !== 2)));
  jest.advanceTimersByTime(100);
  expect(stored()).toEqual({ 'doc sheet-1': { at: 1_000_000, panes: { b: 3 } } });
});

it('keeps the 100 sheets last changed', () => {
  const { setPlaces } = usePanePlaces.getState();
  for (let i = 0; i < 102; i++) {
    setPlaces('doc', `s${i}`, { a: 2 });
    jest.advanceTimersByTime(1);
  }
  jest.advanceTimersByTime(100);
  expect(Object.keys(stored() ?? {})).toHaveLength(100);
  expect(placesOf('doc', 's1')).toEqual({});
  expect(placesOf('doc', 's2')).toEqual({ a: 2 });
});

it('leaves out what it cannot read', () => {
  const good = { at: 2, panes: { a: 2 } };
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 1,
      sheets: { good, noTime: { panes: { a: 2 } }, none: { at: 1, panes: { a: 0 } }, odd: 4 },
    })
  );
  expect(createPanePlacesStore().getState().sheets).toEqual({ good });
});
