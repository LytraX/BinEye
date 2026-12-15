/**
 * The calculator's entries in the operations sidebar (features/node-canvas/picker/ops-sidebar.tsx):
 * the kinds' palette (node-types/palette.ts) with its texts, and what a row has after its name: an
 * operation its symbol (GATES.md, "The sidebar"), the other nodes their ports.
 */
import type { ReactNode } from 'react';
import type { TranslationKey } from '@i18n';
import {
  rowIconClass,
  type SidebarEntry,
  type SidebarGroupSpec,
} from '@features/node-canvas/picker/ops-sidebar-parts';
import { PortMarks, type PortMarkSpec } from '@features/node-canvas/picker/port-marks';
import { isKind, kindOf, modelOf } from '@/words/features/calculator/node-types/models';
import { PORT_GLYPHS, portCarries } from '@/words/features/calculator/node-types/port-shapes';
import { portWords } from '@/words/features/calculator/nodes/port-hover';
import { nodeAccentColor } from '@/words/features/calculator/node-types/node-colors';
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
  /** The ports a new node of the entry has */
  inputs: PortMarkSpec[];
  outputs: PortMarkSpec[];
}

/**
 * Whether a row with a symbol (an operation's) has its ports after it as well. Without them the
 * symbols stand in one column at the rows' end, and say more than two circles and one
 */
const PORTS_WITH_SYMBOL = false;

/** The ports of a new node of the entry, as its row draws them */
function entryPorts(palette: PaletteEntry): Pick<CalculatorEntry, 'inputs' | 'outputs'> {
  const node = palette.create({ x: 0, y: 0 }, null);
  const ports = modelOf(node)?.ports(node) ?? [];
  const operation = isKind(node, 'operation') ? node.operation : undefined;
  const marks = (side: 'in' | 'out'): PortMarkSpec[] =>
    ports
      .filter(port => port.type === (side === 'in' ? 'receiver' : 'transmitter'))
      .map(port => ({
        side,
        glyph: PORT_GLYPHS[portCarries(kindOf(node), operation, port)],
        hover: portWords(node, ports, port),
      }));
  return { inputs: marks('in'), outputs: marks('out') };
}

/**
 * The rows whose name and ports don't fit the sidebar's default width together: a shorter name, the
 * node's own in the hover and for the search. Each selector is named as its composer is
 */
const ROW_NAMES: Readonly<Record<string, TranslationKey>> = {
  'selector.color-rgba': 'tools.words.nodes.rowNames.colorRgbaSelector',
  'selector.integer-words': 'tools.words.nodes.rowNames.integerWordsSelector',
  'composer.color-rgba': 'tools.words.nodes.rowNames.colorRgbaComposer',
  'composer.integer-words': 'tools.words.nodes.rowNames.integerWordsComposer',
  'converter.endianness': 'tools.words.nodes.rowNames.endiannessConverter',
};

export function calculatorGroups(t: Translate): SidebarGroupSpec[] {
  return PALETTE_GROUPS.map(({ group, nameKey }) => ({ key: group, name: t(nameKey) }));
}

export function calculatorEntries(t: Translate): CalculatorEntry[] {
  return paletteEntries().map(palette => {
    const { key, group, labelKey, nameKey, descriptionKey, aliasesKey, colorToken, dividerBefore } =
      palette;
    const mnemonic = nameKey && t(labelKey);
    const others = aliasesKey ? t(aliasesKey).split(',') : [];
    const name = t(nameKey ?? labelKey);
    const rowName = ROW_NAMES[key];
    return {
      key,
      // The key is of the settings: a search finds the names the user sees, a mnemonic typed whole
      // before the names that only start with it (`MUL`, then Multiplexer)
      searchId: mnemonic ?? '',
      title: rowName ? t(rowName) : name,
      aliases: [
        ...(mnemonic ? [mnemonic] : []),
        ...(rowName ? [name] : []),
        ...others.map(word => word.trim()),
      ],
      ...(rowName ? { fullName: name } : {}),
      // The hover's words alone: a search finds an entry by its names
      description: '',
      hover: t(descriptionKey),
      group,
      color: nodeAccentColor(colorToken),
      dividerBefore,
      palette,
      mnemonic,
      ...entryPorts(palette),
    };
  });
}

/**
 * The row's icon in place of its colour bar: a monitor's own in the monitors' quiet colour, whose
 * header is too dark to read as a bar; a Number Link's in its accent
 */
export function entryMark({ palette, color }: CalculatorEntry): ReactNode {
  const { mark: Icon, group } = palette;
  if (!Icon) return undefined;
  return (
    <Icon
      aria-hidden
      className={rowIconClass()}
      style={group === 'monitor' ? undefined : { color }}
    />
  );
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

/** What a row has after its name, at its far right: the symbol, the ports, or both */
export function entryTrail(entry: CalculatorEntry): ReactNode {
  const symbol = entrySymbol(entry);
  if (symbol && !PORTS_WITH_SYMBOL) return symbol;
  return (
    <>
      {symbol}
      <span className={styles.ports}>
        <PortMarks inputs={entry.inputs} outputs={entry.outputs} />
      </span>
    </>
  );
}
