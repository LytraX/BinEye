import { render } from '@testing-library/react';
import type { TranslationKey } from '@i18n';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { ContextMenu } from '@ui/menu';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import { PaletteEntry, paletteButtonBars } from '@/words/features/calculator/node-types/palette';
import { entryItemProps } from './palette-menu';

// The palette menus' symbol column (GATES.md, "Menus and toolbar")

/** The entries of one toolbar menu */
function menuEntries(id: string): PaletteEntry[] {
  const button = paletteButtonBars()
    .flat()
    .find(b => b.id === id);
  if (button?.type !== 'menu') throw new Error(`no palette menu ${id}`);
  return button.entries;
}

/** The operation a menu entry creates */
const operationOf = (entry: PaletteEntry): BitOperation =>
  (entry.create({ x: 0, y: 0 }, null) as { operation: BitOperation }).operation;

const EN: Record<string, string> = {
  'tools.words.nodes.operations.add': 'ADD',
  'tools.words.nodes.operationNames.add': 'Add',
  'tools.words.nodes.operations.bitwise-and': 'AND',
  'tools.words.nodes.operationNames.bitwise-and': 'And',
  'tools.words.nodes.operations.shift-left': '<<',
  'tools.words.nodes.operationNames.shift-left': 'Shift left',
  'tools.words.nodes.operations.popcount': 'POPCNT',
  'tools.words.nodes.operationNames.popcount': 'Pop count',
};
const t = (key: TranslationKey) => EN[key] ?? key;

const ICONED: BitOperation[] = [
  BitOperations.BitwiseAnd,
  BitOperations.BitwiseOr,
  BitOperations.BitwiseXor,
  BitOperations.BitwiseNot,
  BitOperations.BitwiseNand,
  BitOperations.BitwiseNor,
  BitOperations.BitwiseXnor,
  BitOperations.ShiftLeft,
  BitOperations.ShiftRight,
  BitOperations.ShiftRightUnsigned,
  BitOperations.RotateLeft,
  BitOperations.RotateRight,
];

const MENU_IDS = [
  'menu:operation-logic',
  'menu:operation-math',
  'menu:operation-bits',
  'menu:operation-compare',
  'menu:operation-width',
];

describe('entriesOf', () => {
  it('carries the icon of the seven gates, the shifts and the rotates', () => {
    const iconed = MENU_IDS.flatMap(menuEntries)
      .filter(entry => entry.icon !== undefined)
      .map(operationOf);
    expect(iconed.sort()).toEqual([...ICONED].sort());
  });

  it('gives every other entry none', () => {
    // every entry of every menu, and the entries behind the plain buttons (the Numbers)
    const all = paletteButtonBars()
      .flat()
      .flatMap(b => (b.type === 'menu' ? b.entries : [b.entry]));
    const others = all.filter(entry => {
      const operation = operationOfOrNull(entry);
      return operation === null || !ICONED.includes(operation);
    });
    expect(all).toHaveLength(others.length + ICONED.length);
    for (const entry of others) expect(entry.icon).toBeUndefined();
  });
});

function operationOfOrNull(entry: PaletteEntry): BitOperation | null {
  const node = entry.create({ x: 0, y: 0 }, null) as { operation?: BitOperation };
  return node.operation ?? null;
}

/** One entry of a menu by its operation */
function entryFor(menuId: string, operation: BitOperation): PaletteEntry {
  const entry = menuEntries(menuId).find(e => operationOfOrNull(e) === operation);
  if (!entry) throw new Error(`no ${operation} entry in ${menuId}`);
  return entry;
}

describe('entryItemProps', () => {
  const andEntry = entryFor('menu:operation-logic', BitOperations.BitwiseAnd);
  const addEntry = entryFor('menu:operation-math', BitOperations.Add);
  const shiftEntry = entryFor('menu:operation-bits', BitOperations.ShiftLeft);
  const popEntry = entryFor('menu:operation-bits', BitOperations.Popcount);

  it('renders an icon entry as a symbol and a name', () => {
    const props = entryItemProps(andEntry, t);
    expect(props.label).toBe('And');
    const { container } = render(<div>{props.symbol}</div>);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    // an icon is aria-hidden: the name is the entry's accessible text (GATES.md)
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    // the outline takes the secondary text colour, the body the entry's accent
    const wrapper = svg?.closest('span') as HTMLElement;
    expect(wrapper.style.color).toBe('var(--joy-palette-text-secondary)');
    expect(wrapper.style.fill).toBe(nodeAccentColor('operationBitwise'));
  });

  it('renders the shift entries with their icon too', () => {
    expect(entryItemProps(shiftEntry, t).label).toBe('Shift left');
    const { container } = render(<div>{entryItemProps(shiftEntry, t).symbol}</div>);
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('renders a chip of the mnemonic when the entry has no icon', () => {
    const props = entryItemProps(popEntry, t);
    expect(props.label).toBe('Pop count');
    const { container } = render(<div>{props.symbol}</div>);
    // the chip is real text: the accessible name of the entry reads `POPCNT Pop count`
    expect(container.textContent).toBe('POPCNT');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('keeps an entry without a nameKey the plain text item it was', () => {
    const mapperEntry = menuEntries('menu:mapper')[0];
    const props = entryItemProps(mapperEntry, t);
    expect(props.label).toBe(t(mapperEntry.labelKey));
    expect(props.symbol).toBeUndefined();
  });

  it('lays the symbol column before the name in a menu item', () => {
    for (const [entry, symbolText, name] of [
      [addEntry, 'ADD', 'Add'],
      [andEntry, undefined, 'And'],
    ] as [PaletteEntry, string | undefined, string][]) {
      const props = entryItemProps(entry, t);
      const { container } = render(<ContextMenu.Item label={props.label} symbol={props.symbol} />);
      const item = container.querySelector('div') as HTMLElement;
      expect(item.children[1]?.textContent).toBe(name); // the name span, after the column
      if (symbolText) expect(item.children[0].textContent).toBe(symbolText);
      else expect(item.children[0].querySelector('svg')).not.toBeNull();
    }
  });
});
