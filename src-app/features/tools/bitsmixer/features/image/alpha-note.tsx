/** What Premultiply alpha says under its rows: how many pixels lost a value, when any did */
import { useTranslation } from 'react-i18next';
import { useOwnFacts } from './own-facts';
import styles from './decode-view.module.scss';

export const PREMULTIPLY = 'image.alpha.premultiply';

/** The op's own JSON (premultiply_alpha.cpp, say) */
interface AlphaFacts {
  lost: number;
}

/** `back`: the colours were divided by their alpha */
export function AlphaNote({ nodeId, back }: { nodeId: string; back: boolean }) {
  const { t, i18n } = useTranslation();
  const lost = useOwnFacts<AlphaFacts>(nodeId)?.lost;
  if (!lost) return null;
  return (
    <div className={`${styles.line} ${styles.quiet}`} data-bm-alpha-note>
      {t(`tools.bitsmixer.nodes.alpha.${back ? 'above' : 'clear'}`, {
        count: lost,
        pixels: lost.toLocaleString(i18n.language),
      })}
    </div>
  );
}
