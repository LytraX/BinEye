import { CHANNEL_SETS } from '@shared/domain/channels';
import type { PixelFormat } from '@shared/tools/bitsmixer/image-value';
import { channelsChange } from './channels-note';

const change = (format: PixelFormat, set: (typeof CHANNEL_SETS)[number], asGrey = true) => {
  const found = channelsChange({ format }, set, asGrey);
  return found && `${found.why} ${found.to}`;
};

describe('channelsChange', () => {
  it('says nothing of a picture that passes or stays its kind', () => {
    expect(change('index8', 'rgba')).toBeNull();
    expect(change('grey16', 'rgba')).toBeNull();
    expect(CHANNEL_SETS.filter(set => change('rgb565', set))).toEqual([]);
  });

  it('says that an index picture went through its palette', () => {
    expect(change('index8', 'rgb')).toBe('palette rgba8');
    expect(change('index8', 'g')).toBe('palette grey8');
    expect(change('index8', 'g', false)).toBe('palette rgba8');
  });

  it('says that a grey picture became RGBA, and only when it did', () => {
    expect(change('grey8', 'rgb')).toBeNull();
    expect(change('grey8', 'r')).toBeNull();
    expect(change('grey1', 'r', false)).toBe('grey rgba8');
    expect(change('grey8', 'none')).toBe('grey rgba8');
    expect(change('grey16be', 'gb')).toBe('grey rgba16');
  });
});
