/**
 * What the op Channels says under its rows: that an index picture went through its palette, and that
 * a grey one became RGBA, as its three channels aren't equal any more.
 */
import { useTranslation } from 'react-i18next';
import { ALL_CHANNELS, isChannelSet, onlyChannel, type ChannelSet } from '@shared/domain/channels';
import type { ImageInfo, PixelFormat } from '@shared/tools/bitsmixer/image-value';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { useImageFacts } from './use-image-facts';
import styles from './decode-view.module.scss';

/** What the op makes of an index or a grey picture, when that isn't the same kind of picture */
export function channelsChange(
  { format }: Pick<ImageInfo, 'format'>,
  set: ChannelSet,
  asGrey: boolean
): { why: 'palette' | 'grey'; to: PixelFormat } | null {
  if (set === ALL_CHANNELS) return null;
  const grey = asGrey && onlyChannel(set) !== null;
  if (format === 'index8') return { why: 'palette', to: grey ? 'grey8' : 'rgba8' };
  if (!format.startsWith('grey') || grey || set === 'rgb') return null;
  return { why: 'grey', to: format.startsWith('grey16') ? 'rgba16' : 'rgba8' };
}

export function ChannelsNote({ nodeId, params }: { nodeId: string; params: OpNode['params'] }) {
  const { t } = useTranslation();
  const { source } = useWiredSource(nodeId, 'in');
  const facts = useImageFacts(
    source?.resultId ?? null,
    source && !source.first ? source.port : undefined,
    source?.type === 'image'
  );
  const set = isChannelSet(params.channels) ? params.channels : ALL_CHANNELS;
  const change = facts && channelsChange(facts, set, params.asGrey !== false);
  if (!change) return null;
  const format = (f: PixelFormat) => t(`tools.bitsmixer.image.formats.${f}`);
  return (
    <div className={`${styles.line} ${styles.quiet}`} data-bm-channels-note={change.why}>
      {t(`tools.bitsmixer.nodes.channels.${change.why}`, {
        from: format(facts.format),
        to: format(change.to),
      })}
    </div>
  );
}
