/** What a node says of the SVG it drew: Decode image, on its node and on a wire's chip, and Draw SVG */
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { opTitle } from '@shared/tools/bitsmixer/ops';
import { DRAW_SVG } from '@shared/tools/bitsmixer/projection/converters';
import type { SvgFacts, SvgMissing } from '@shared/tools/bitsmixer/decode-facts';
import styles from './decode-view.module.scss';

const GROUNDS = ['white', 'black', 'nothing'] as const;

interface SvgNotesProps {
  facts: SvgFacts;
  /** Draw SVG's *On*; none: Decode image drew it, at a size and on a ground that it says */
  on?: unknown;
}

export function SvgNotes({ facts, on }: SvgNotesProps) {
  const { t, i18n } = useTranslation();
  const K = 'tools.bitsmixer.nodes.svg' as const;
  const number = (n: number) => n.toLocaleString(i18n.language);
  const missing = Object.entries(facts.missing ?? {}) as [SvgMissing, number][];
  const ground = GROUNDS.find(g => g === on);
  return (
    <>
      {on === undefined && (
        <div className={styles.line} data-bm-svg-drawn>
          {t(`${K}.drawn`, { width: number(facts.width), height: number(facts.height) })}
        </div>
      )}
      {/* What isn't drawn may be why nothing shows, and then no ground helps */}
      {facts.blank && !missing.length && (
        <div className={cc([styles.line, styles.kept])} data-bm-svg-blank>
          {ground ? t(`${K}.blank.${ground}`) : t(`${K}.blank.decoded`, { op: opTitle(DRAW_SVG) })}
        </div>
      )}
      {missing.length > 0 && (
        <div className={cc([styles.line, styles.kept])} data-bm-svg-not-drawn>
          {t(`${K}.notDrawn`, {
            what: missing
              .map(([what, count]) => `${t(`${K}.missing.${what}`)} (${number(count)})`)
              .join(', '),
          })}
        </div>
      )}
    </>
  );
}
