import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import type { TranslationKey } from '@i18n';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { ContextMenu } from '@ui/menu';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import { PaletteEntry, paletteButtonBars } from '@/words/features/calculator/node-types/palette';
import { entryItemProps, menuItemChildren } from './palette-menu';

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
  'tools.words.nodes.operationNames.bitwise-xnor': 'Xnor',
  'tools.words.nodes.operations.half-adder': 'HA',
  'tools.words.nodes.operationNames.half-adder': 'Half adder',
  'tools.words.nodes.operations.full-adder': 'FA',
  'tools.words.nodes.operationNames.full-adder': 'Full adder',
  'tools.words.nodes.operations.mux': 'MUX',
  'tools.words.nodes.operationNames.mux': 'Multiplexer',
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
  // the composites read as the gates do, with an icon rather than a chip (GATES.md)
  BitOperations.HalfAdder,
  BitOperations.FullAdder,
  BitOperations.Mux,
];

const MENU_IDS = [
  'menu:operation-logic',
  'menu:operation-math',
  'menu:operation-bits',
  'menu:operation-compare',
  'menu:operation-width',
];

describe('entriesOf', () => {
  it('carries the icon of the seven gates, the shifts, the rotates and the three composites', () => {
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

// The Logic menu as GATES.md, "Menus and toolbar" asks for it: the seven gates, a divider, the
// three composites, each with its icon; the other four menus as they were (task 82)
describe('the Logic menu', () => {
  const LOGIC: BitOperation[] = [
    BitOperations.BitwiseAnd,
    BitOperations.BitwiseOr,
    BitOperations.BitwiseXor,
    BitOperations.BitwiseNot,
    BitOperations.BitwiseNand,
    BitOperations.BitwiseNor,
    BitOperations.BitwiseXnor,
    BitOperations.HalfAdder,
    BitOperations.FullAdder,
    BitOperations.Mux,
  ];
  const items = (id: string) => menuItemChildren(menuEntries(id), t, () => () => undefined);
  const isDivider = (item: ReactElement) => item.type === ContextMenu.Divider;
  const labelOf = (item: ReactElement) => (item.props as { label?: string }).label;

  it('lists the seven gates, then the half adder, the full adder and the multiplexer', () => {
    expect(menuEntries('menu:operation-logic').map(operationOf)).toEqual(LOGIC);
  });

  it('asks for one divider, before the first composite', () => {
    const divided = menuEntries('menu:operation-logic').filter(e => e.dividerBefore === true);
    expect(divided.map(operationOf)).toEqual([BitOperations.HalfAdder]);
    // and no other entry in the palette asks for one, but the Float menu's two (below)
    const all = paletteButtonBars()
      .flat()
      .flatMap(b => (b.type === 'menu' ? b.entries : [b.entry]));
    expect(all.filter(e => e.dividerBefore === true).map(operationOf)).toEqual([
      BitOperations.HalfAdder,
      BitOperations.FloatEquals,
      BitOperations.IntToFloat,
    ]);
  });

  it('renders exactly one divider, between the last gate and the half adder', () => {
    const content = items('menu:operation-logic');
    expect(content.filter(isDivider)).toHaveLength(1);
    // ten entries plus the divider
    expect(content).toHaveLength(LOGIC.length + 1);
    const at = content.findIndex(isDivider);
    expect(at).toBe(LOGIC.indexOf(BitOperations.HalfAdder));
    const after = content[at + 1];
    const before = content[at - 1];
    if (after === undefined || before === undefined) throw new Error('the menu is too short');
    expect(labelOf(after)).toBe('Half adder');
    expect(labelOf(before)).toBe('Xnor');
  });

  it('leaves the other four operation menus alone: no divider, one item per entry', () => {
    for (const id of MENU_IDS.filter(id => id !== 'menu:operation-logic')) {
      const content = items(id);
      expect(content.some(isDivider)).toBe(false);
      expect(content).toHaveLength(menuEntries(id).length);
      expect(content.map(labelOf)).toEqual(
        menuEntries(id).map(entry => t(entry.nameKey ?? entry.labelKey))
      );
    }
  });

  it('draws the composite entries with their icon and their name', () => {
    for (const [operation, name] of [
      [BitOperations.HalfAdder, 'Half adder'],
      [BitOperations.FullAdder, 'Full adder'],
      [BitOperations.Mux, 'Multiplexer'],
    ] as [BitOperation, string][]) {
      const props = entryItemProps(entryFor('menu:operation-logic', operation), t);
      expect(props.label).toBe(name);
      const { container } = render(<div>{props.symbol}</div>);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
      // the gates' accent tints the composite's body, as it does a gate's
      const wrapper = svg?.closest('span') as HTMLElement;
      expect(wrapper.style.fill).toBe(nodeAccentColor('operationBitwise'));
    }
  });
});

// The Float menu as FLOAT_OPERATION.md, "The palette" lays it out: 17 entries in three groups, the
// arithmetic, the compares and the conversions, a divider before each group but the first
describe('the Float menu', () => {
  const ARITHMETIC: BitOperation[] = [
    BitOperations.FloatAdd,
    BitOperations.FloatSub,
    BitOperations.FloatMul,
    BitOperations.FloatDiv,
    BitOperations.FloatSqrt,
    BitOperations.FloatFma,
    BitOperations.FloatNegate,
    BitOperations.FloatAbsolute,
    BitOperations.FloatMin,
    BitOperations.FloatMax,
  ];
  const COMPARES: BitOperation[] = [
    BitOperations.FloatEquals,
    BitOperations.FloatLessThan,
    BitOperations.FloatLessOrEqual,
    BitOperations.FloatUnordered,
  ];
  const CONVERSIONS: BitOperation[] = [
    BitOperations.IntToFloat,
    BitOperations.FloatToInt,
    BitOperations.FloatConvert,
  ];
  const FLOAT = [...ARITHMETIC, ...COMPARES, ...CONVERSIONS];
  const items = () =>
    menuItemChildren(menuEntries('menu:operation-float'), t, () => () => undefined);

  it('lists the 17 entries on bar 1, after Width', () => {
    expect(menuEntries('menu:operation-float').map(operationOf)).toEqual(FLOAT);
    const bar1 = paletteButtonBars()[1].map(b => b.id);
    expect(bar1.slice(-2)).toEqual(['menu:operation-width', 'menu:operation-float']);
  });

  it('renders a divider before the compares and one before the conversions', () => {
    const content = items();
    expect(content).toHaveLength(FLOAT.length + 2);
    const at = content.flatMap((item, i) => (item.type === ContextMenu.Divider ? [i] : []));
    expect(at).toEqual([ARITHMETIC.length, ARITHMETIC.length + COMPARES.length + 1]);
  });

  it('shows each entry with its mnemonic chip and its name, no icon', () => {
    for (const entry of menuEntries('menu:operation-float')) {
      expect(entry.icon).toBeUndefined();
      const props = entryItemProps(entry, t);
      expect(props.label).toBe(t(entry.nameKey ?? entry.labelKey));
    }
  });
});
