import { useEngineStore, type StripResult } from './engine-store';
import { OLD_RESULT_MS } from './old-results';

const result = (key?: string): StripResult => ({
  ...{ head: new Uint8Array([1]), size: 1, known: 1, state: 'done' },
  ...(key === undefined ? {} : { key }),
});
const shown = () => Object.keys(useEngineStore.getState().results).sort().join('');
const store = useEngineStore.getState;

beforeEach(() => {
  jest.useFakeTimers();
  store().reset();
  store().setKeys({ a: 'a1', b: 'b1' });
  store().setResult('a', result('a1'));
  store().setResult('b', result('b1'));
});
afterEach(() => jest.useRealTimers());

it('drops the result of older inputs after a moment, however often they change meanwhile', () => {
  store().setKeys({ a: 'a2', b: 'b1' });
  jest.advanceTimersByTime(OLD_RESULT_MS - 50);
  store().setKeys({ a: 'a3', b: 'b1' });
  expect(shown()).toBe('ab');
  jest.advanceTimersByTime(60);
  expect(shown()).toBe('b');
});

it('keeps one whose value came, or is the same again', () => {
  store().setKeys({ a: 'a2', b: 'b2' });
  store().setResult('a', result('a2'));
  store().setKeys({ a: 'a2', b: 'b1' });
  jest.advanceTimersByTime(OLD_RESULT_MS * 3);
  expect(shown()).toBe('ab');
  // Counted from here, not from the change before
  store().setKeys({ a: 'a3', b: 'b1' });
  jest.advanceTimersByTime(OLD_RESULT_MS - 10);
  expect(shown()).toBe('ab');
});

it('drops the error that the engine said of it, and no run', () => {
  const error = { key: 'nodes.noInput', values: {} };
  store().mergeStatus({ a: { state: 'error', error }, b: { state: 'running' } }, 1);
  store().setKeys({ a: 'a2', b: 'b2' });
  jest.advanceTimersByTime(OLD_RESULT_MS + 10);
  expect([shown(), store().status]).toEqual(['', { b: { state: 'running' } }]);
});

it('leaves a result of no key, and what another sheet shows', () => {
  store().setResult('a', result());
  store().setKeys({ a: 'a2', b: 'b2' });
  store().forgetNodes();
  store().setResult('b', result('b9'));
  jest.advanceTimersByTime(OLD_RESULT_MS * 3);
  expect(shown()).toBe('b');
});
