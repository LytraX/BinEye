/**
 * The calculator's entries in the operations sidebar (features/node-canvas/picker/ops-sidebar.tsx):
 * the kinds' palette (node-types/palette.ts) with its texts, and the symbol an operation has after
 * its name (GATES.md, "The sidebar").
 */
import type { ReactNode } from 'react';
import type { TranslationKey } from '@i18n';
import type {
  SidebarEntry,
  SidebarGroupSpec,
} from '@features/node-canvas/picker/ops-sidebar-parts';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import {
  PALETTE_GROUPS,
  paletteEntries,
  type PaletteEntry,
} from '@/words/features/calculator/node-types/palette';
import styles from './calculator-sheet.module.scss';

type Translate = (key: TranslationKey) => string;

/** A row of the calculator's sidebar */
export interface CalculatorEntry extends SidebarEntry {
  palette: PaletteEntry;
  /** An operation's mnemonic (`ADD`, `<<`): none for the other nodes, which have no symbol */
  mnemonic?: string;
}

export function calculatorGroups(t: Translate): SidebarGroupSpec[] {
  return PALETTE_GROUPS.map(({ group, nameKey }) => ({ key: group, name: t(nameKey) }));
}

export function calculatorEntries(t: Translate): CalculatorEntry[] {
  return paletteEntries().map(palette => {
    const { key, group, labelKey, nameKey, aliasesKey, colorToken, dividerBefore } = palette;
    const mnemonic = nameKey && t(labelKey);
    const others = aliasesKey ? t(aliasesKey).split(',') : [];
    const title = t(nameKey ?? labelKey);
    return {
      key,
      // The key is of the settings: a search finds the names the user sees, a mnemonic typed whole
      // before the names that only start with it (`MUL`, then Multiplexer)
      searchId: mnemonic ?? '',
      title,
      aliases: [...(mnemonic ? [mnemonic] : []), ...others.map(word => word.trim())],
      // In the row's hover: the name whole, where a narrow panel cuts it
      description: title,
      group,
      color: nodeAccentColor(colorToken),
      dividerBefore,
      palette,
      mnemonic,
    };
  });
}

/**
 * An operation's symbol, its gate icon or its mnemonic in a chip, at the row's far right; nothing
 * for an entry without one
 */
export function entrySymbol(entry: CalculatorEntry): ReactNode {
  if (!entry.mnemonic) return undefined;
  const Icon = entry.palette.icon;
  if (!Icon) return <span className={styles.chip}>{entry.mnemonic}</span>;
  // The icon reads as the node body's corner (GATES.md, "The icons"): the secondary text colour for
  // the outline, the entry's accent for the body tint, at full opacity
  return (
    <span
      className={styles.symbolIcon}
      style={{ color: 'var(--joy-palette-text-secondary)', fill: entry.color }}
    >
      <Icon />
    </span>
  );
}
