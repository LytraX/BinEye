/** Which pane of the sidebar's window each pin is in, on this device */
import { createPanePlacesStore, placesIn } from './pane-places';

const KEY = 'tool-gauges-panes';
const stored = () =>
  (JSON.parse(localStorage.getItem(KEY) ?? '{}') as { sheets?: Record<string, unknown> }).sheets;

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  localStorage.clear();
});
afterEach(() => jest.useRealTimers());

it('keeps each sheet’s, and nothing for one without any', () => {
  const store = createPanePlacesStore(KEY);
  const { setPlaces } = store.getState();
  setPlaces('s1', { a: 1, b: 2 });
  setPlaces('s2', {});
  jest.advanceTimersByTime(100);
  expect([placesIn(store, 's1'), placesIn(store, 's2')]).toEqual([{ a: 1, b: 2 }, {}]);
  expect(stored()).toEqual({ s1: { at: 1_000_000, panes: { a: 1, b: 2 } } });

  setPlaces('s1', {});
  jest.advanceTimersByTime(100);
  expect(stored()).toEqual({});
});

it('keeps the 100 sheets last changed', () => {
  const store = createPanePlacesStore(KEY);
  for (let i = 0; i < 102; i++) {
    store.getState().setPlaces(`s${i}`, { a: 2 });
    jest.advanceTimersByTime(1);
  }
  jest.advanceTimersByTime(100);
  expect(Object.keys(stored() ?? {})).toHaveLength(100);
  expect(placesIn(store, 's1')).toEqual({});
  expect(placesIn(store, 's2')).toEqual({ a: 2 });
});

it('leaves out what it cannot read', () => {
  const good = { at: 2, panes: { a: 2 } };
  localStorage.setItem(
    KEY,
    JSON.stringify({
      version: 1,
      sheets: { good, noTime: { panes: { a: 2 } }, none: { at: 1, panes: { a: 0 } }, odd: 4 },
    })
  );
  expect(createPanePlacesStore(KEY).getState().sheets).toEqual({ good });
});
