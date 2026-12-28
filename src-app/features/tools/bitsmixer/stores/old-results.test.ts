import { useEngineStore, type StripResult } from './engine-store';
import { OLD_RESULT_MS, STALE_MS } from './old-results';

const result = (key?: string): StripResult => ({
  ...{ head: new Uint8Array([1]), size: 1, known: 1, state: 'done' },
  ...(key === undefined ? {} : { key }),
});
const store = useEngineStore.getState;
const idsOf = (of: object) => Object.keys(of).sort().join('');
/** The nodes with a result, and those whose result is shown as old */
const shown = () => [idsOf(store().results), idsOf(store().aged)];

beforeEach(() => {
  jest.useFakeTimers();
  store().reset();
  store().setKeys({ a: 'a1', b: 'b1' });
  store().setResult('a', result('a1'));
  store().setResult('b', result('b1'));
});
afterEach(() => jest.useRealTimers());

it('shows the result of older inputs as old, then drops it, however often they change', () => {
  store().setKeys({ a: 'a2', b: 'b1' });
  jest.advanceTimersByTime(OLD_RESULT_MS - 50);
  store().setKeys({ a: 'a3', b: 'b1' });
  expect(shown()).toEqual(['ab', '']);
  jest.advanceTimersByTime(60);
  expect(shown()).toEqual(['ab', 'a']);
  store().setKeys({ a: 'a4', b: 'b1' });
  jest.advanceTimersByTime(STALE_MS - OLD_RESULT_MS - 20);
  expect(shown()).toEqual(['ab', 'a']);
  jest.advanceTimersByTime(20);
  expect(shown()).toEqual(['b', '']);
  expect(store().late).toEqual({ a: true });
});

it('keeps one whose value came, or is the same again', () => {
  store().setKeys({ a: 'a2', b: 'b2' });
  jest.advanceTimersByTime(OLD_RESULT_MS + 10);
  expect(shown()).toEqual(['ab', 'ab']);
  store().setResult('a', result('a2'));
  store().setKeys({ a: 'a2', b: 'b1' });
  expect(shown()).toEqual(['ab', '']);
  jest.advanceTimersByTime(STALE_MS * 3);
  expect(shown()).toEqual(['ab', '']);
  // Counted from here, not from the change before
  store().setKeys({ a: 'a3', b: 'b1' });
  jest.advanceTimersByTime(OLD_RESULT_MS - 10);
  expect(shown()).toEqual(['ab', '']);
});

it('counts a change that the engine has not taken from when it was made', () => {
  jest.advanceTimersByTime(OLD_RESULT_MS);
  store().ageOld(['a', 'none']);
  expect(shown()).toEqual(['ab', 'a']);
  jest.advanceTimersByTime(300);
  store().setKeys({ a: 'a2', b: 'b2' });
  expect(shown()).toEqual(['ab', 'a']);
  jest.advanceTimersByTime(STALE_MS - OLD_RESULT_MS - 290);
  expect(shown()).toEqual(['b', 'b']);
});

it('keeps it when that change is taken back', () => {
  store().ageOld(['a']);
  store().setKeys({ a: 'a1', b: 'b1' });
  expect(shown()).toEqual(['ab', '']);
  jest.advanceTimersByTime(STALE_MS * 2);
  expect(shown()).toEqual(['ab', '']);
});

it('drops the error that the engine said of it, and no run', () => {
  const error = { key: 'nodes.noInput', values: {} };
  store().mergeStatus({ a: { state: 'error', error }, b: { state: 'running' } }, 1);
  store().setKeys({ a: 'a2', b: 'b2' });
  jest.advanceTimersByTime(STALE_MS + 10);
  expect([shown()[0], store().status]).toEqual(['', { b: { state: 'running' } }]);
});

it('leaves a result of no key, and what another sheet shows', () => {
  store().setResult('a', result());
  store().setKeys({ a: 'a2', b: 'b2' });
  store().forgetNodes();
  store().setResult('b', result('b9'));
  jest.advanceTimersByTime(STALE_MS * 3);
  expect(shown()).toEqual(['b', '']);
});
