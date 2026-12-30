/**
 * One chain as the picker, the library's place and the import's list show it (bitsmixer-chains.md
 * 5.1, 5.5, 2.7): the chain mark, its name in the card's colour bar, its category, its
 * description's line and a quiet line under it (its origin or its case against its source). The
 * words of the origins and the cases are here too, so the three lists say them the same way, and
 * the instance's mark says its origin with them.
 */
import type { ReactNode } from 'react';
import cc from 'classcat';
import { LuComponent } from 'react-icons/lu';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type {
  AddCase,
  ChainOrigin,
  Lineage,
  LineageCase,
} from '@shared/tools/bitsmixer/chain-lineage';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { lineOfColour } from '@shared/theme/node-lines';
import type { Tr } from '@shared/tools/bitsmixer/tr';
import styles from './chain-row.module.scss';

const L = 'tools.bitsmixer.library';

/**
 * Where a chain comes from, in words (1.7): built in, in the library, in this document only. A
 * built-in chain whose copy a newer BinEye made, or that this BinEye doesn't ship, says whose copy
 * is used. Empty while it's unknown (the library isn't read)
 */
export function originText(t: Tr, origin: ChainOrigin, kase?: LineageCase | null): string {
  if (kase === 'unknown') return '';
  if (kase === 'madeByNewer') return t(`${L}.case.madeByNewer`);
  if (kase === 'notShipped') return t(`${L}.case.notShipped`);
  return t(`${L}.origin.${origin}`);
}

/**
 * A case in words, one vocabulary for every place that says one: an instance's mark (a version
 * against its source), the picker's lines, and what *Add to library* and an import would do. The
 * source is the library, or BinEye for a built-in chain. Null when there's nothing to say (the
 * library isn't read)
 */
export function caseText(
  t: Tr,
  kase: LineageCase | AddCase,
  source: 'library' | 'builtIn' = 'library',
  reason?: string
): string | null {
  switch (kase) {
    case 'newerAtSource':
      return t(`${L}.case.newer.${source}`);
    case 'newerInLibrary':
      return t(`${L}.case.newer.library`);
    case 'changedHere':
      return t(`${L}.case.changed.${source}`);
    case 'bothChanged':
      return t(`${L}.case.both.${source}`);
    case 'kept':
      return t(`${L}.case.kept`);
    case 'notInLibrary':
      return t(`${L}.case.notInLibrary`);
    case 'madeByNewer':
      return t(`${L}.case.madeByNewer`);
    case 'notShipped':
      return t(`${L}.case.notShipped`);
    case 'sourceUnreadable':
    case 'unreadable':
      return reason ? t(`${L}.case.unreadableWhy`, { reason }) : t(`${L}.case.unreadable`);
    case 'add':
      return t(`${L}.case.add`);
    case 'replace':
      return t(`${L}.case.replace`);
    case 'same':
      return t(`${L}.case.same`);
    default:
      return null;
  }
}

/** A version's case against its source, from its lineage: nothing for the same version */
export function lineageText(t: Tr, lineage: Lineage | null): string | null {
  if (!lineage || lineage.case === 'same') return null;
  return caseText(t, lineage.case, lineage.origin === 'builtIn' ? 'builtIn' : 'library');
}

export interface ChainRowProps {
  card: ChainDoc['card'];
  /** The card's colour bar before the text (the picker draws its own) */
  bar?: boolean;
  /** The category's name, after the title */
  category?: string | null;
  /** The description's line */
  description?: boolean;
  /** A quiet line under it: an origin, a case, a warning */
  note?: string | null;
  /** The note as a warning */
  warning?: boolean;
  /** The name in bold (a chain's own part's head) */
  strong?: boolean;
  /** After the text: the row's own controls */
  children?: ReactNode;
  className?: string;
}

/** A chain's row: the mark, the name (the card's colour bar), its lines */
export function ChainRow({
  card,
  bar = true,
  category,
  description = false,
  note,
  warning = false,
  strong = false,
  children,
  className,
}: ChainRowProps) {
  return (
    <span className={cc([styles.row, className])} data-bm-chain-row={card.name}>
      {bar && (
        <span
          className={styles.bar}
          style={{ backgroundColor: lineOfColour(chainColor(card)) }}
          aria-hidden
        />
      )}
      <span className={styles.text}>
        <span className={styles.title}>
          <LuComponent className={styles.mark} aria-hidden />
          <span className={cc([styles.name, strong && styles.strong])}>{card.name}</span>
          {category && <span className={styles.category}>{category}</span>}
        </span>
        {description && card.description && (
          <span className={styles.description}>{card.description}</span>
        )}
        {note && (
          <span className={cc([styles.note, warning && styles.warning])} data-bm-chain-note>
            {note}
          </span>
        )}
      </span>
      {children}
    </span>
  );
}
