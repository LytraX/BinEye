/** Encode animation's node: its file in a line, and when its delays were rounded */
import { render } from '@testing-library/react';
import '@i18n';
import { AnimationLines, type AnimationFacts } from './animation-note';

const said = (facts: Partial<AnimationFacts>) => {
  const { container } = render(
    <AnimationLines facts={{ frames: 3, width: 1480, height: 270, ms: 1210, ...facts }} />
  );
  return [...container.children].map(line => line.textContent);
};

describe('what Encode animation says of its file', () => {
  it('is its frames, its size and how long it lasts', () => {
    expect(said({})).toEqual(['3 frames · 1,480 × 270 · 1.21 s']);
    expect(said({ frames: 1, ms: 250 })).toEqual(['1 frame · 1,480 × 270 · 250 ms']);
    expect(said({ frames: 1200, ms: 0 })).toEqual(['1,200 frames · 1,480 × 270 · 0 ms']);
  });

  it('has a second line when the format rounded the delays', () => {
    expect(said({ rounded: true })).toHaveLength(2);
  });
});
