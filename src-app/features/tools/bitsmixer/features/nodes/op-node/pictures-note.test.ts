import '@i18n';
import { comparedAs, differText } from './pictures-note';

describe('what Compare images says of its pictures', () => {
  it('names the one with a palette, and the one that had to become 16 bits', () => {
    expect(comparedAs('rgba8', 'bgr8')).toEqual([[], []]);
    expect(comparedAs('index8', 'rgba8')).toEqual([['palette'], []]);
    expect(comparedAs('grey16be', 'grey8')).toEqual([[], ['widened']]);
    expect(comparedAs('index8', 'rgba16')).toEqual([['palette', 'widened'], []]);
  });

  it('counts the pixels that differ', () => {
    expect(differText(0n, 65536)).toBe('0 of 65,536 pixels differ');
    expect(differText(1n, 65536)).toBe('1 of 65,536 pixels differs');
    expect(differText(12345n, 65536)).toBe('12,345 of 65,536 pixels differ');
  });
});
