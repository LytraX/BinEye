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
import type { ChainOrigin, Lineage } from '@shared/tools/bitsmixer/chain-lineage';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import styles from './chain-row.module.scss';

type Tr = (key: string, values?: Record<string, unknown>) => string;

const L = 'tools.bitsmixer.library';

/**
 * Where a chain comes from, in words (1.7): built in, in the library, in this document only; a
 * built-in chain this BinEye ships at another version, or doesn't ship, says whose copy is used.
 * Empty while it's unknown (the library isn't read)
 */
export function originText(t: Tr, lineage: Lineage | null, origin?: ChainOrigin): string {
  if (!lineage) return origin ? t(`${L}.origin.${origin}`) : '';
  if (lineage.case === 'unknown') return '';
  if (lineage.case === 'madeByNewer') return t(`${L}.mark.madeByNewer`);
  if (lineage.case === 'notShipped') return t(`${L}.mark.notShipped`);
  if (lineage.case === 'notInLibrary') return t(`${L}.mark.notInLibrary`);
  return t(`${L}.origin.${lineage.origin}`);
}

/**
 * A version's case against its source, in words: newer at the source, changed here, both, kept
 * here, the source unreadable; null when there's nothing to say (the same version, or unknown)
 */
export function caseText(t: Tr, lineage: Lineage | null): string | null {
  if (!lineage) return null;
  const source = lineage.origin === 'builtIn' ? 'builtIn' : 'library';
  switch (lineage.case) {
    case 'newerAtSource':
      return t(`${L}.mark.newer.${source}`);
    case 'changedHere':
      return t(`${L}.mark.changed.${source}`);
    case 'bothChanged':
      return t(`${L}.mark.both.${source}`);
    case 'kept':
      return t(`${L}.mark.kept`);
    case 'sourceUnreadable':
      return t(`${L}.mark.unreadableShort`);
    default:
      return null;
  }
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
          style={{ backgroundColor: chainColor(card as Parameters<typeof chainColor>[0]) }}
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
