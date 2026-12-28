/**
 * What Encode animation says of its file under its rows: "6 frames · 480 × 270 · 1.21 s", and that
 * the format couldn't keep every delay as it was.
 */
import { useTranslation } from 'react-i18next';
import { useOwnFacts } from './own-facts';
import styles from './decode-view.module.scss';

export const ENCODE_ANIMATION = 'image.animation.encode';

/** The op's own JSON (encode_animation.cpp, end) */
export interface AnimationFacts {
  frames: number;
  width: number;
  height: number;
  /** All delays together */
  ms: number;
  rounded?: boolean;
}

export function AnimationLines({ facts }: { facts: AnimationFacts }) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.animation' as const;
  const number = (n: number) => n.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  const said = [
    t(`${K}.frames`, { count: facts.frames, frames: number(facts.frames) }),
    t(`${K}.size`, { width: number(facts.width), height: number(facts.height) }),
    facts.ms < 1000
      ? t(`${K}.ms`, { ms: number(facts.ms) })
      : t(`${K}.seconds`, { seconds: number(facts.ms / 1000) }),
  ];
  return (
    <>
      <div className={styles.line} data-bm-animation-facts>
        {said.join(' · ')}
      </div>
      {facts.rounded && (
        <div className={`${styles.line} ${styles.quiet}`} data-bm-animation-rounded>
          {t(`${K}.rounded`)}
        </div>
      )}
    </>
  );
}

export function AnimationNote({ nodeId }: { nodeId: string }) {
  const facts = useOwnFacts<AnimationFacts>(nodeId);
  return facts && <AnimationLines facts={facts} />;
}
