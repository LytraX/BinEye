import { isKnownNode, NODE_SUBTYPES } from '@shared/format/words';
import type { BitOperation } from '@shared/domain/blocks';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import * as calculator from '@/words/stores/document/calculator-sheet';
import { getNodeConnectionDefinitions } from '../helpers/connection-helpers';
import { droppedWire } from '../helpers/wire-rules';
import { NODE_MODELS } from './models';
import { estimatedSizes } from './node-sizes';

type Size = [width: number, height: number];

/** `offsetWidth` and `offsetHeight` in the app, with nothing wired and with 8, 64 and 256 bits */
const MEASURED: Record<string, string> = {
  number: '200x149 200x149 354x159 354x253',
  'mapper.bits': '360x158 360x158 383x164 511x580',
  'mapper.color32': '384x375 384x375 384x375 384x375',
  'selector.integer-words': '280x84 322x188 322x288 422x412',
  'selector.color-rgba': '200x249 200x249 200x249 200x249',
  'selector.bit-range': '280x176 280x140 280x140 280x140',
  'composer.integer-words': '300x141 300x107 300x107 300x107',
  'composer.color-rgba': '210x283 210x249 210x249 210x249',
  'converter.endianness': '240x84 240x92 240x92 240x200',
  'monitor.number': '202x108 202x275 346x289 346x500',
  'monitor.color': '202x108 202x108 376x247 376x247',
  'monitor.bits': '202x108 360x158 383x164 511x580',
  'monitor.led': '202x156 202x156 204x171 578x171',
  switch: '200x86 200x86 200x86 200x86',
  reroute: '32x32 32x32 32x32 32x32',
  'bitwise-not': '360x146 360x146 394x150 394x244',
  'bitwise-and': '360x146 360x146 394x150 394x244',
  'bitwise-or': '360x146 360x146 394x150 394x244',
  'bitwise-xor': '360x146 360x146 394x150 394x221',
  'shift-left': '360x205 360x205 394x209 394x280',
  'shift-right': '360x205 360x205 394x209 394x280',
  'shift-right-unsigned': '360x205 360x205 394x209 394x280',
  add: '360x172 360x172 394x200 394x366',
  sub: '360x172 360x172 394x176 394x247',
  mul: '360x172 360x172 394x205 394x400',
  div: '360x172 360x218 394x222 394x294',
  mod: '360x146 360x146 394x150 394x221',
  negate: '360x172 360x172 394x200 394x366',
  absolute: '360x172 360x172 394x176 394x270',
  min: '360x146 360x146 394x150 394x244',
  max: '360x146 360x146 394x150 394x244',
  'rotate-left': '360x205 360x205 394x209 394x303',
  'rotate-right': '360x205 360x205 394x209 394x303',
  popcount: '360x146 360x146 394x150 394x221',
  'leading-zeros': '360x146 360x146 394x150 394x221',
  'trailing-zeros': '360x146 360x146 394x150 394x221',
  'highest-bit': '360x146 360x146 394x150 394x221',
  parity: '360x146 360x146 360x146 360x146',
  'bit-test': '360x183 360x183 360x183 360x183',
  equals: '360x146 360x146 360x146 360x146',
  'not-equals': '360x146 360x146 360x146 360x146',
  'less-than': '360x146 360x146 360x146 360x146',
  'less-or-equal': '360x146 360x146 360x146 360x146',
  'sign-extend': '360x192 360x192 360x192 360x192',
  'zero-extend': '360x192 360x192 360x192 360x192',
  truncate: '360x192 360x192 360x192 360x192',
  resize: '360x192 360x192 360x192 360x192',
  'as-signed': '360x146 360x146 394x150 394x244',
  'as-unsigned': '360x146 360x146 394x150 394x244',
  'bitwise-nand': '360x146 360x146 394x150 394x244',
  'bitwise-nor': '360x146 360x146 394x150 394x244',
  'bitwise-xnor': '360x146 360x146 394x150 394x244',
  'half-adder': '360x192 360x192 394x196 394x291',
  'full-adder': '360x192 360x192 394x196 394x314',
  mux: '360x146 360x146 360x146 360x146',
  'float-add': '360x322 360x322 394x322 394x323',
  'float-sub': '360x322 360x322 394x322 394x322',
  'float-mul': '360x322 360x322 394x322 394x322',
  'float-div': '360x344 360x344 394x344 394x344',
  'float-sqrt': '360x278 360x278 394x278 394x278',
  'float-fma': '360x322 360x322 394x322 394x323',
  'float-negate': '360x192 360x192 394x192 394x193',
  'float-absolute': '360x192 360x192 394x192 394x193',
  'float-min': '360x214 360x214 394x214 394x215',
  'float-max': '360x214 360x214 394x214 394x215',
  'float-equals': '360x214 360x214 360x214 360x214',
  'float-less-than': '360x214 360x214 360x214 360x214',
  'float-less-or-equal': '360x214 360x214 360x214 360x214',
  'float-unordered': '360x214 360x214 360x214 360x214',
  'int-to-float': '360x278 360x278 394x278 394x279',
  'float-to-int': '360x300 394x300 394x300 394x300',
  'float-convert': '360x364 394x364 394x364 394x364',
};
const WIDTHS = [0, 8, 64, 256];
/** A place may take more room than the node, and never less */
const SPARE = 40;

const OPERATIONS: readonly string[] = NODE_SUBTYPES.operation.known;
const KINDS = Object.keys(NODE_MODELS).filter(kind => kind !== 'operation');

/** One node with every input it has wired to a Number of so many bits */
function estimated(called: string, bits: number): Size {
  const models = NODE_MODELS as Record<string, { create(...args: unknown[]): CalculatorNode }>;
  const node = OPERATIONS.includes(called)
    ? models.operation.create({ x: 0, y: 0 }, { operation: called as BitOperation })
    : models[called].create({ x: 0, y: 0 }, called === 'number' ? { refId: null } : {});
  const source = models.number.create({ x: 0, y: 0 }, { refId: null });
  const value = { int: BigInt('0x' + '9c'.repeat(bits / 8 || 1)), intResolution: bits as 8 };
  let sheet = createCalculatorSheet('c', 'C');
  for (const one of [source, node]) {
    sheet = calculator.addNode(sheet, one as never);
    if (bits && isKnownNode(one) && one.type === 'number')
      sheet = calculator.setNumberNodeValue(sheet, one.id, value);
  }
  const [out] = getNodeConnectionDefinitions(source).filter(p => p.type === 'transmitter');
  for (const port of getNodeConnectionDefinitions(node)) {
    if (!bits || port.type !== 'receiver') continue;
    const [from, to] = [
      { node: source.id, port: out.id },
      { node: node.id, port: port.id },
    ];
    const nodes = sheet.nodes as CalculatorNode[];
    if (droppedWire(nodes, sheet.edges, from, to, null))
      sheet = calculator.connect(sheet, from, to, {});
  }
  const nodes = sheet.nodes as CalculatorNode[];
  const size = estimatedSizes(nodes, sheet.edges, new Map()).get(node.id);
  return [size?.width ?? 0, size?.height ?? 0];
}

describe('the sizes Words nodes will be drawn with', () => {
  it('are known for every type', () => {
    expect(Object.keys(MEASURED).sort()).toEqual([...KINDS, ...OPERATIONS].sort());
  });

  it.each(Object.keys(MEASURED))('hold a %s as the app draws it', called => {
    WIDTHS.forEach((bits, i) => {
      const [width, height] = estimated(called, bits);
      const [drawnWidth, drawnHeight] = MEASURED[called].split(' ')[i].split('x').map(Number);
      const spare = [width - drawnWidth, height - drawnHeight];
      const fits = spare.every(left => left >= 0 && left <= SPARE);
      expect({ bits, spare, fits }).toMatchObject({ fits: true });
    });
  });
});
