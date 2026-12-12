/**
 * The calculator's entries in the operations sidebar (features/node-canvas/picker/ops-sidebar.tsx):
 * the kinds' palette (node-types/palette.ts) with its texts, and the symbol an operation has before
 * its name (GATES.md, "The sidebar").
 */
import type { ReactNode } from 'react';
import cc from 'classcat';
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
 * An operation's symbol, its gate icon or its mnemonic in a chip; nothing for an entry without one.
 * The column is as wide as the widest symbol listed with it: each row holds, unseen,
 * the longest chips, and an icon's room where there are icons
 */
export function entrySymbol(entry: CalculatorEntry, shown: readonly CalculatorEntry[]): ReactNode {
  if (!entry.mnemonic) return undefined;
  const Icon = entry.palette.icon;
  const chips = shown.flatMap(e => (e.mnemonic && !e.palette.icon ? [e.mnemonic] : []));
  const longest = Math.max(0, ...chips.map(chip => chip.length));
  const icons = shown.some(e => e.palette.icon);
  return (
    <span className={cc([styles.symbol, icons && styles.withIcons])}>
      {Icon ? (
        // The icon reads as the node body's corner (GATES.md, "The icons"): the secondary text
        // colour for the outline, the entry's accent for the body tint, at full opacity
        <span
          className={styles.symbolIcon}
          style={{ color: 'var(--joy-palette-text-secondary)', fill: entry.color }}
        >
          <Icon />
        </span>
      ) : (
        // A chip is real text: the row's text reads e.g. `ADD Add`
        <span className={styles.chip}>{entry.mnemonic}</span>
      )}
      {chips
        .filter(chip => chip.length === longest && chip !== entry.mnemonic)
        .map(chip => (
          <span key={chip} className={styles.chipRoom} data-chip={chip} aria-hidden />
        ))}
    </span>
  );
}
