/**
 * The calculator's entries in the operations sidebar: their keys (the pins are kept by them), their
 * groups and order, the node each creates, what the search finds, and the operations' symbols.
 */
import { render } from '@testing-library/react';
import { i18n, type TranslationKey } from '@i18n';
import { BitOperation, BitOperations } from '@shared/domain/blocks';
import { lineOfColour } from '@shared/theme/node-lines';
import { themeCssColor } from '@shared/theme/theme';
import type { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';
import { searchSidebarEntries } from '@shared/utils/sidebar-search';
import { kindOf } from '@shared/tools/words/node-types/models';
import { nodeAccentColor } from '@shared/tools/words/node-types/node-colors';
import { nodeColorToken } from '@/words/features/calculator/node-types/registry';
import {
  calculatorEntries,
  calculatorGroups,
  entryMark,
  entrySymbol,
  entryTrail,
} from './sidebar-entries';
import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';

jest.mock('./calculator-sheet.module.scss', () => ({
  __esModule: true,
  default: new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? key : undefined) }),
}));

const t = (key: TranslationKey) => i18n.t(key);
const entries = calculatorEntries(t);

function entryOf(key: string) {
  const entry = entries.find(e => e.key === key);
  if (!entry) throw new Error(`no entry ${key}`);
  return entry;
}

/** Every entry, by its group's shown name. The keys are in users' settings: one never changes */
const KEYS: Record<string, string[]> = {
  Numbers: ['number', 'number.link', 'switch'],
  Wiring: ['reroute'],
  Mappers: ['mapper.bits', 'mapper.color32'],
  Selectors: ['selector.integer-words', 'selector.color-rgba', 'selector.bit-range'],
  Composers: ['composer.integer-words', 'composer.color-rgba'],
  Converters: ['converter.endianness'],
  Monitors: ['monitor.number', 'monitor.color', 'monitor.bits', 'monitor.led'],
  Logic: [
    'operation.bitwise-and',
    'operation.bitwise-or',
    'operation.bitwise-xor',
    'operation.bitwise-not',
    'operation.bitwise-nand',
    'operation.bitwise-nor',
    'operation.bitwise-xnor',
    'operation.half-adder',
    'operation.full-adder',
    'operation.mux',
  ],
  Math: [
    'operation.add',
    'operation.sub',
    'operation.mul',
    'operation.div',
    'operation.mod',
    'operation.negate',
    'operation.absolute',
    'operation.min',
    'operation.max',
  ],
  Bits: [
    'operation.shift-left',
    'operation.shift-right',
    'operation.shift-right-unsigned',
    'operation.rotate-left',
    'operation.rotate-right',
    'operation.popcount',
    'operation.leading-zeros',
    'operation.trailing-zeros',
    'operation.highest-bit',
    'operation.parity',
    'operation.bit-test',
  ],
  Compare: [
    'operation.equals',
    'operation.not-equals',
    'operation.less-than',
    'operation.less-or-equal',
  ],
  Width: [
    'operation.sign-extend',
    'operation.zero-extend',
    'operation.truncate',
    'operation.resize',
    'operation.as-signed',
    'operation.as-unsigned',
  ],
  Float: [
    'operation.float-add',
    'operation.float-sub',
    'operation.float-mul',
    'operation.float-div',
    'operation.float-sqrt',
    'operation.float-fma',
    'operation.float-negate',
    'operation.float-absolute',
    'operation.float-min',
    'operation.float-max',
    'operation.float-equals',
    'operation.float-less-than',
    'operation.float-less-or-equal',
    'operation.float-unordered',
    'operation.int-to-float',
    'operation.float-to-int',
    'operation.float-convert',
  ],
};

describe('the entries', () => {
  it('have a key each, no two alike', () => {
    expect(new Set(entries.map(e => e.key)).size).toBe(entries.length);
  });

  it('are in their groups, in their order, under the keys kept in the settings', () => {
    const listed = calculatorGroups(t).map(({ key, name }) => [
      name,
      entries.filter(e => e.group === key).map(e => e.key),
    ]);
    expect(listed).toEqual(Object.entries(KEYS));
    expect(entries.map(e => e.key)).toEqual(Object.values(KEYS).flat());
  });

  it('create the node of their kind and operation, where asked', () => {
    for (const { key, palette } of entries) {
      const choice = palette.numberSheet ? 'sheet-1' : null;
      const node = palette.create({ x: 12, y: -7 }, choice);
      const { refId, operation } = node as { refId?: string | null; operation?: BitOperation };
      expect({ x: node.x, y: node.y }).toEqual({ x: 12, y: -7 });
      expect(refId ?? null).toBe(key === 'number.link' ? 'sheet-1' : null);
      const variant = operation ?? (refId ? 'link' : null);
      expect([kindOf(node), variant].filter(Boolean).join('.')).toBe(key);
    }
  });

  it('only a Number Link asks for a number sheet', () => {
    expect(entries.filter(e => e.palette.numberSheet).map(e => e.key)).toEqual(['number.link']);
  });

  it('have a thin line before Logic’s composites and before Float’s compares and conversions', () => {
    expect(entries.filter(e => e.dividerBefore).map(e => e.key)).toEqual([
      'operation.half-adder',
      'operation.float-equals',
      'operation.int-to-float',
    ]);
  });
});

describe('the search', () => {
  const found = (query: string) => searchSidebarEntries(entries, query).map(e => e.key);

  it.each<[string, string[]]>([
    ['shl', ['operation.shift-left']],
    ['shr', ['operation.shift-right', 'operation.shift-right-unsigned']],
    ['<<', ['operation.shift-left']],
    ['>>>', ['operation.shift-right-unsigned']],
    ['>>', ['operation.shift-right', 'operation.shift-right-unsigned']],
    ['shift', ['operation.shift-left', 'operation.shift-right', 'operation.shift-right-unsigned']],
    ['popcnt', ['operation.popcount']],
    ['pop count', ['operation.popcount']],
    ['led', ['monitor.led']],
    ['%', ['operation.mod']],
    ['+', ['operation.add', 'operation.float-add']],
    ['&', ['operation.bitwise-and']],
    ['!=', ['operation.not-equals']],
    ['byte swap', ['converter.endianness']],
    ['endian', ['converter.endianness']],
    ['link', ['number.link']],
    // A name shortened in its row is found by the node's own
    ['color rgba', ['selector.color-rgba', 'composer.color-rgba']],
    ['endianness converter', ['converter.endianness']],
    // A key's own words aren't a name
    ['operation', []],
    ['bitwise', []],
  ])('"%s"', (query, keys) => {
    expect(found(query)).toEqual(keys);
  });

  // What Enter adds: the one named exactly, before the names that only start so
  it.each([
    ['<', 'operation.less-than'],
    ['le', 'operation.less-or-equal'],
    ['ne', 'operation.not-equals'],
    ['mul', 'operation.mul'],
    ['MOD', 'operation.mod'],
    ['fma', 'operation.float-fma'],
    ['mu', 'operation.mux'],
  ])('"%s" first finds %s', (query, key) => {
    expect(found(query)[0]).toBe(key);
  });
});

describe('the symbols', () => {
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
  const draw = (key: string) => render(<div>{entrySymbol(entryOf(key))}</div>).container;

  it('are icons on the gates, the shifts, the rotates and the composites, and on nothing else', () => {
    const iconed = entries.filter(e => e.palette.icon).map(e => e.key);
    expect(iconed.sort()).toEqual(ICONED.map(o => `operation.${o}`).sort());
  });

  it('every operation has one, no other node does', () => {
    for (const entry of entries) {
      const drawn = draw(entry.key).querySelector('.symbolIcon, .chip') !== null;
      expect([entry.key, drawn]).toEqual([entry.key, entry.key.startsWith('operation.')]);
    }
  });

  it('an icon is hidden from the accessible name, its body in the entry’s accent', () => {
    const svg = draw('operation.mux').querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    const wrapper = svg?.closest('span') as HTMLElement;
    expect(wrapper.style.color).toBe('var(--joy-palette-text-secondary)');
    expect(wrapper.style.fill).toBe(nodeAccentColor('bits'));
    expect(entryOf('operation.mux').title).toBe('Multiplexer');
  });

  it('a chip is the mnemonic’s text', () => {
    const drawn = draw('operation.popcount');
    expect(drawn.textContent).toBe('POPCNT');
    expect(drawn.querySelector('svg')).toBeNull();
    expect(entryOf('operation.popcount').title).toBe('Pop count');
  });
});

describe('the ports', () => {
  const marksOf = (key: string) =>
    [
      ...render(<div>{entryTrail(entryOf(key))}</div>).container.querySelectorAll<HTMLElement>(
        '[data-picker-glyph]'
      ),
    ].map(mark => [
      mark.dataset.pickerGlyph,
      mark.querySelector<HTMLElement>('[data-port-glyph]')?.dataset.portGlyph,
      anchorText(mark),
    ]);

  it('are the new node’s, in their shapes, each with its hover', () => {
    expect(marksOf('number')).toEqual([
      ['out', 'circle', 'A number out.'],
      ['out', 'square', 'A mapper link out.'],
    ]);
    expect(marksOf('switch')).toEqual([['out', 'diamond', 'One bit: yes or no, out.']]);
    expect(marksOf('mapper.bits').map(m => m.slice(0, 2))).toEqual([['in', 'square']]);
    expect(marksOf('converter.endianness').map(m => m.slice(0, 2))).toEqual([
      ['in', 'circle'],
      ['out', 'circle'],
    ]);
  });

  it('a name shortened for its row is whole in the hover', () => {
    const { title, fullName } = entryOf('composer.integer-words');
    expect([title, fullName]).toEqual(['Words Composer', 'Integer Words Composer']);
  });

  it('what the node does is in the hover, one to three sentences of it', () => {
    for (const { key, hover = '' } of entries) {
      const sentences = hover.split(/(?<=[.?])\s+(?=\p{Lu}|\d)/u).length;
      expect([key, sentences >= 1 && sentences <= 3, /[`{}]/.test(hover)]).toEqual([
        key,
        true,
        false,
      ]);
    }
    expect(new Set(entries.map(entry => entry.hover)).size).toBe(entries.length);
  });

  it('a row with a symbol has the symbol alone', () => {
    for (const entry of entries) {
      const ports = marksOf(entry.key).length > 0;
      expect([entry.key, ports]).toEqual([entry.key, !entry.mnemonic]);
    }
  });
});

describe('the colours', () => {
  const category = (name: 'input' | 'monitor' | (typeof CATEGORIES)[number]) =>
    themeCssColor(`tools.bitsmixer.categories.${name}`);

  it.each<[string, string]>([
    ['Numbers', category('input')],
    ['Mappers', category('analyse')],
    ['Selectors', category('parse')],
    ['Composers', category('format')],
    ['Converters', category('bytes')],
    ['Monitors', category('monitor')],
    ['Logic', category('bits')],
    ['Bits', category('bits')],
    ['Math', category('math')],
    ['Compare', category('math')],
    ['Width', category('math')],
    ['Float', category('math')],
  ])('%s have BitsMixer’s, in the row and on the node', (group, color) => {
    for (const key of KEYS[group]) {
      // A Number Link has its number sheet's, in a header's tone
      const link = themeCssColor('tools.words.sheets.calculator.nodes.link');
      const own = key === 'number.link' ? link : color;
      const { palette, color: row } = entryOf(key);
      const node = palette.create({ x: 0, y: 0 }, palette.numberSheet ? 'sheet-1' : null);
      expect([key, row, nodeAccentColor(nodeColorToken(node))]).toEqual([key, own, own]);
    }
  });

  it('draw a Number Link’s outline as its number sheet’s mark', () => {
    const link = themeCssColor('tools.words.sheets.calculator.nodes.link');
    expect(lineOfColour(link)).toBe(themeCssColor('tools.words.sheets.number.accent'));
  });

  it('the monitors and a Number Link have an icon in place of the bar', () => {
    const marked = entries.filter(e => entryMark(e)).map(e => e.key);
    expect(marked).toEqual(['number.link', ...KEYS.Monitors]);
  });
});
