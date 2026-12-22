import { lengthOk } from './length-constraint';

it('checks a length against one length, a list or a range', () => {
  expect(lengthOk(16, [16, 24, 32])).toBe(true);
  expect(lengthOk(15, [16, 24, 32])).toBe(false);
  expect(lengthOk(16, 16)).toBe(true);
  expect(lengthOk(0, { min: 1 })).toBe(false);
  expect(lengthOk(5, { min: 1, max: 8 })).toBe(true);
  expect(lengthOk(9, undefined)).toBe(true);
});
