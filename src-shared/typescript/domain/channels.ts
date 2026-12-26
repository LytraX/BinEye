/**
 * Which of a picture's four channels are on: every combination by its letters, `none` for none. The
 * op Channels has them as its parameter's values, and an Image view keeps one with its node.
 */
export const CHANNELS = ['r', 'g', 'b', 'a'] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_SETS = [
  'rgba',
  'rgb',
  'rga',
  'rba',
  'gba',
  'rg',
  'rb',
  'ra',
  'gb',
  'ga',
  'ba',
  'r',
  'g',
  'b',
  'a',
  'none',
] as const;
export type ChannelSet = (typeof CHANNEL_SETS)[number];
export const ALL_CHANNELS: ChannelSet = 'rgba';

export const isChannelSet = (value: unknown): value is ChannelSet =>
  CHANNEL_SETS.includes(value as ChannelSet);

export const channelOn = (set: ChannelSet, channel: Channel): boolean =>
  set !== 'none' && set.includes(channel);

/** The one channel that is on; null when there are none or several */
export const onlyChannel = (set: ChannelSet): Channel | null =>
  set.length === 1 ? (set as Channel) : null;

/** A channel switched */
export function switchChannel(set: ChannelSet, channel: Channel): ChannelSet {
  const on = CHANNELS.filter(c => channelOn(set, c) !== (c === channel));
  return (on.join('') || 'none') as ChannelSet;
}

/** Only this channel on; all of them when it already is the only one */
export const soloChannel = (set: ChannelSet, channel: Channel): ChannelSet =>
  set === channel ? ALL_CHANNELS : channel;
