import { computeCompactBitsLayout } from './compact-bits';

it.each([300, 66, 40, 0])('has a dot to draw in a box %d px wide', width => {
  expect(computeCompactBitsLayout(1024, width).dotSize).toBeGreaterThan(0);
});
