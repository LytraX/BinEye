/**
 * An image's size and format where there may be no room for both ("240 × 180 · RGBA 8"): the
 * format shows whole or not at all, never cut
 */
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

export function ImageFacts({ text }: { text: string }) {
  const [size, ...format] = text.split(' · ');
  return (
    <span className={styles.imageFacts}>
      <span>{size}</span>
      {format.length > 0 && <span>{` · ${format.join(' · ')}`}</span>}
    </span>
  );
}
