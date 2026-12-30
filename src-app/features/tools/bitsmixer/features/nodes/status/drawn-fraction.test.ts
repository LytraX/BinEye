import { drawnFraction } from './drawn-fraction';

let mockLinux = false;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  get isLinux() {
    return mockLinux;
  },
}));

it('is what the engine reports, and none without a total', () => {
  mockLinux = false;
  expect(drawnFraction(1234, 10_000)).toBe(0.1234);
  expect(drawnFraction(3, 2)).toBe(1);
  expect(drawnFraction(5, 0)).toBeNull();
});

it('changes once in a percent in the Linux app', () => {
  mockLinux = true;
  const drawn = new Set(Array.from({ length: 10_001 }, (_, done) => drawnFraction(done, 10_000)));
  expect(drawn.size).toBe(101);
});
