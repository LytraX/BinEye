import '@i18n';
import { coloursFrom, comparedAs, differText } from './pictures-note';

describe('what Compare images says of its pictures', () => {
  it('names the one with a palette, and the one that had to become 16 bits', () => {
    expect(comparedAs('rgba8', 'bgr8')).toEqual([[], []]);
    expect(comparedAs('index8', 'rgba8')).toEqual([['palette'], []]);
    expect(comparedAs('grey16be', 'grey8')).toEqual([[], ['widened']]);
    expect(comparedAs('index8', 'rgba16')).toEqual([['palette', 'widened'], []]);
  });

  it('names a grey one beside one in colour', () => {
    expect(comparedAs('grey8', 'rgba8')).toEqual([['grey'], []]);
    expect(comparedAs('rgba16', 'grey1')).toEqual([[], ['grey', 'widened']]);
    expect(comparedAs('grey8', 'grey1')).toEqual([[], []]);
    expect(coloursFrom('grey8', ['grey8', 'grey8', 'index8'])).toEqual(['grey']);
    expect(coloursFrom('grey8', ['grey8'])).toEqual([]);
  });

  it('counts the pixels that differ', () => {
    expect(differText(0n, 65536)).toBe('0 of 65,536 pixels differ');
    expect(differText(1n, 65536)).toBe('1 of 65,536 pixels differs');
    expect(differText(12345n, 65536)).toBe('12,345 of 65,536 pixels differ');
  });
});
