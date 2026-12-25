/** Several changes of the engine store as one, which its subscribers hear of once */
import { useEngineStore, type StripResult } from './engine-store';

const strip = (size: number): StripResult => ({
  head: new Uint8Array(0),
  size,
  known: size,
  state: 'done',
});
const store = () => useEngineStore.getState();
let heard: number;
let off: () => void;
beforeEach(() => {
  store().reset();
  heard = 0;
  off = useEngineStore.subscribe(() => heard++);
});
afterEach(() => off());

it('is one change, each of its steps on top of the one before', () => {
  store().mergeStatus({ a: { state: 'running' }, b: { state: 'running' } }, 1);
  heard = 0;
  store().atOnce(() => {
    store().endRuns(['a'], 'done');
    store().setResult('a', strip(1));
    store().atOnce(() => store().endRuns(['b'], 'done'));
    store().setResult('b', strip(2));
    expect(store().resultOf('b')).toEqual(strip(2));
    expect(heard).toBe(0);
  });
  expect(heard).toBe(1);
  expect(store().results).toEqual({ a: strip(1), b: strip(2) });
  expect(store().status).toEqual({ a: { state: 'done' }, b: { state: 'done' } });
  expect(store().runningSince).toEqual({});
});

it('says nothing when nothing changed, and keeps what was done before an error', () => {
  store().atOnce(() => undefined);
  expect(heard).toBe(0);
  expect(() =>
    store().atOnce(() => {
      store().setResult('a', strip(1));
      throw new Error('no');
    })
  ).toThrow('no');
  expect(store().results.a).toEqual(strip(1));
  store().setResult('b', strip(2));
  expect(Object.keys(store().results)).toEqual(['a', 'b']);
});
