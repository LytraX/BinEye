/**
 * What Bit plane, Lowest bits, Split channels, Histogram, Pixels to bytes and Convolve say under
 * their rows: that a picture with a palette gave the colours of its palette, that a grey one has
 * one value a pixel, and how many bits at the end filled no byte.
 */
import { useTranslation } from 'react-i18next';
import { ALL_CHANNELS, CHANNELS, channelOn, isChannelSet } from '@shared/domain/channels';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { CONVOLVE } from '@shared/tools/bitsmixer/convolve-kernels';
import { PIXELS_TO_BYTES } from '@shared/tools/bitsmixer/projection/converters';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import styles from '@/bitsmixer/features/image/decode-view.module.scss';

const BIT_PLANE = 'image.bits.plane';
const LOWEST_BITS = 'image.bits.lowest';
const SPLIT_CHANNELS = 'image.channels.split';
export const HISTOGRAM = 'image.analyse.histogram';

export const PIXELS_NOTE_OPS: ReadonlySet<string> = new Set([
  BIT_PLANE,
  LOWEST_BITS,
  SPLIT_CHANNELS,
  HISTOGRAM,
  PIXELS_TO_BYTES,
  CONVOLVE,
]);

interface PixelsNotes {
  /** Which of the picture's values were taken, when that isn't plain from its format */
  taken: 'palette' | 'grey' | null;
  bitsLeft: number;
}

type Picture = Pick<ImageInfo, 'format' | 'alpha' | 'width' | 'height'>;

export function pixelsNotes(
  op: string,
  { format, alpha, width, height }: Picture,
  params: OpNode['params']
): PixelsNotes {
  const index = format === 'index8';
  const grey = format.startsWith('grey');
  if (op === HISTOGRAM) return { taken: index ? 'palette' : grey ? 'grey' : null, bitsLeft: 0 };
  if (op === PIXELS_TO_BYTES) {
    const written = params.format !== undefined && params.format !== 'asIs';
    return { taken: index && written ? 'palette' : null, bitsLeft: 0 };
  }
  if (op === SPLIT_CHANNELS || op === CONVOLVE)
    return { taken: index ? 'palette' : null, bitsLeft: 0 };
  if (op === BIT_PLANE) {
    const { channel } = params;
    if (index) return { taken: channel === 'index' ? null : 'palette', bitsLeft: 0 };
    // Grey is what it has, and the op refuses the other two
    const plain = channel === 'grey' || channel === 'alpha' || channel === 'index';
    return { taken: grey && !plain ? 'grey' : null, bitsLeft: 0 };
  }
  const set = isChannelSet(params.channels) ? params.channels : ALL_CHANNELS;
  // The op refuses these
  if (set === 'none' || (channelOn(set, 'a') && !alpha && !index))
    return { taken: null, bitsLeft: 0 };
  const values = grey ? 1 : CHANNELS.filter(c => channelOn(set, c)).length;
  const bits = width * height * values * Number(params.bits);
  return { taken: index ? 'palette' : grey ? 'grey' : null, bitsLeft: bits % 8 };
}

export function PixelsNote({
  nodeId,
  op,
  params,
}: {
  nodeId: string;
  op: string;
  params: OpNode['params'];
}) {
  const { t } = useTranslation();
  const { source } = useWiredSource(nodeId, 'in');
  const facts = useImageFacts(
    source?.resultId ?? null,
    source && !source.first ? source.port : undefined,
    source?.type === 'image'
  );
  if (!facts) return null;
  const { taken, bitsLeft } = pixelsNotes(op, facts, params);
  const lines = [
    taken &&
      t(`tools.bitsmixer.nodes.pixels.${taken}`, {
        from: t(`tools.bitsmixer.image.formats.${facts.format}`),
      }),
    bitsLeft > 0 && t('tools.bitsmixer.nodes.pixels.bitsLeft', { count: bitsLeft }),
  ].filter(Boolean);
  if (!lines.length) return null;
  return (
    <div className={`${styles.line} ${styles.quiet}`} data-bm-pixels-note>
      {lines.join(' · ')}
    </div>
  );
}
