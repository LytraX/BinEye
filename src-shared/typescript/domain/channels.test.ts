import { CHANNEL_SETS, isChannelSet, onlyChannel, soloChannel, switchChannel } from './channels';

describe('channel sets', () => {
  it('has every combination once', () => {
    expect(new Set(CHANNEL_SETS).size).toBe(16);
    expect(CHANNEL_SETS.every(isChannelSet)).toBe(true);
    expect([undefined, '', 'bgr', 'rgbaa', 7].some(isChannelSet)).toBe(false);
  });

  it('switches one, and twice gives the set back', () => {
    expect(switchChannel('rgba', 'g')).toBe('rba');
    expect(switchChannel('ba', 'r')).toBe('rba');
    expect(switchChannel('a', 'a')).toBe('none');
    for (const set of CHANNEL_SETS) {
      for (const channel of ['r', 'g', 'b', 'a'] as const) {
        const next = switchChannel(set, channel);
        expect(isChannelSet(next)).toBe(true);
        expect(switchChannel(next, channel)).toBe(set);
      }
    }
  });

  it('leaves only one, and brings all back from it', () => {
    expect(soloChannel('rgba', 'b')).toBe('b');
    expect(soloChannel('none', 'b')).toBe('b');
    expect(soloChannel('b', 'b')).toBe('rgba');
    expect(soloChannel('b', 'r')).toBe('r');
    expect(CHANNEL_SETS.filter(onlyChannel)).toEqual(['r', 'g', 'b', 'a']);
  });
});
