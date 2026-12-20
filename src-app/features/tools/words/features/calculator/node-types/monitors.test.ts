/**
 * The monitors: empty states, "Copy all values" text, and a Bits monitor's stored form through a
 * load -> save round trip. Spec: docs/en/architecture/sheets/calculator/nodes/MONITOR.md.
 */
import '@i18n';
import { parseDocument, serializeDocument } from '@shared/format/words';
import { useDocumentStore } from '../../../stores/document-store';
import type { ComputedValue } from '@shared/tools/words/node-values';
import {
  bitsMonitorCopyText,
  BitsMonitorNode,
} from '@shared/tools/words/node-types/monitor-bits/model';
import {
  colorMonitorColor,
  colorMonitorCopyText,
  ColorMonitorNode,
} from '@shared/tools/words/node-types/monitor-color/model';
import {
  monitorEmptyState,
  numberMonitorCopyText,
  NumberMonitorNode,
} from '@shared/tools/words/node-types/monitor-number/model';

const value = (v: bigint, bits: 8 | 16 | 32 | 64 | 1024): ComputedValue => ({
  value: v,
  bits,
  signed: false,
});

const numberMonitor = (fields: Partial<NumberMonitorNode> = {}): NumberMonitorNode => ({
  id: 'mon',
  type: 'monitor',
  x: 0,
  y: 0,
  monitorType: 'number',
  ...fields,
});

const colorMonitor: ColorMonitorNode = {
  id: 'c',
  type: 'monitor',
  x: 0,
  y: 0,
  monitorType: 'color',
};
const bitsMonitor: BitsMonitorNode = { id: 'b', type: 'monitor', x: 0, y: 0, monitorType: 'bits' };

describe('monitorEmptyState', () => {
  it.each(['monitor.number', 'monitor.color', 'monitor.bits'] as const)(
    '%s without a value shows "no value"',
    kind => {
      expect(monitorEmptyState(kind, null)).toBe('noValue');
    }
  );

  it('a Number or Bits monitor shows any value', () => {
    expect(monitorEmptyState('monitor.number', value(0n, 8))).toBeNull();
    expect(monitorEmptyState('monitor.bits', value(0n, 8))).toBeNull();
    expect(monitorEmptyState('monitor.bits', value(1n, 1024))).toBeNull();
  });

  it('a Color monitor needs 32 bits or more', () => {
    expect(monitorEmptyState('monitor.color', value(0xffn, 8))).toBe('noColorData');
    expect(monitorEmptyState('monitor.color', value(0xffffn, 16))).toBe('noColorData');
    expect(monitorEmptyState('monitor.color', value(0n, 32))).toBeNull();
    expect(monitorEmptyState('monitor.color', value(0n, 64))).toBeNull();
  });
});

describe('Number monitor copy text', () => {
  it('is null without a value', () => {
    expect(numberMonitorCopyText(numberMonitor(), null)).toBeNull();
  });

  it('signed: the decimal row as shown, then the default formats', () => {
    expect(numberMonitorCopyText(numberMonitor(), value(0xffn, 8))).toBe(
      ['8 BIT SIGNED: -1', 'BASE 2: 11111111', 'BASE 8: 377', 'BASE 16: FF'].join('\n')
    );
  });

  it('unsigned', () => {
    expect(
      numberMonitorCopyText(numberMonitor({ signed: false, converters: ['A16'] }), value(0xffn, 8))
    ).toBe(['8 BIT UNSIGNED: 255', 'BASE 16: FF'].join('\n'));
  });

  it('formats in the order shown, with long and float prefixes; unknown formats are skipped', () => {
    expect(
      numberMonitorCopyText(
        numberMonitor({ signed: false, converters: ['ASCII36', 'X7', 'F', 'A2'] }),
        value(0x3f800000n, 32)
      )
    ).toBe(
      [
        '32 BIT UNSIGNED: 1065353216',
        'BASE 36: HMA7SW',
        'FLOAT 32: 1.0',
        'BASE 2: 111111100000000000000000000000',
      ].join('\n')
    );
  });

  it('bases outside 2–64 are skipped like unknown formats', () => {
    expect(
      numberMonitorCopyText(
        numberMonitor({ signed: false, converters: ['A1', 'A0', 'A16', 'A65', 'A100'] }),
        value(165n, 8)
      )
    ).toBe(['8 BIT UNSIGNED: 165', 'BASE 16: A5'].join('\n'));
  });

  it('no formats: the decimal row only', () => {
    expect(numberMonitorCopyText(numberMonitor({ converters: [] }), value(5n, 16))).toBe(
      '16 BIT SIGNED: 5'
    );
  });
});

describe('Color monitor copy text', () => {
  it('is null without a value or under 32 bits', () => {
    expect(colorMonitorCopyText(colorMonitor, null)).toBeNull();
    expect(colorMonitorCopyText(colorMonitor, value(0xffffn, 16))).toBeNull();
  });

  it('the color as hex, then R, G, B, A (the first 32 bits; R is the low byte)', () => {
    const text = ['#c86432ff', 'R: 200', 'G: 100', 'B: 50', 'A: 255'].join('\n');
    expect(colorMonitorCopyText(colorMonitor, value(0xff3264c8n, 32))).toBe(text);
    expect(colorMonitorCopyText(colorMonitor, value(0x12345678_ff3264c8n, 64))).toBe(text);
    expect(colorMonitorColor(value(0xff3264c8n, 32))).toMatchObject({
      r: 200,
      g: 100,
      b: 50,
      a: 255,
    });
  });
});

describe('Bits monitor copy text', () => {
  it('is null without a value', () => {
    expect(bitsMonitorCopyText(bitsMonitor, null)).toBeNull();
  });

  it('the bits, most significant first, in groups of 8, with the width', () => {
    expect(bitsMonitorCopyText(bitsMonitor, value(0x12n, 8))).toBe('8 bits: 00010010');
    expect(bitsMonitorCopyText(bitsMonitor, value(0x80001234n, 32))).toBe(
      '32 bits: 10000000 00000000 00010010 00110100'
    );
  });

  it('the widest input: 1024 bits in 128 groups', () => {
    const text = bitsMonitorCopyText(bitsMonitor, value((1n << 1023n) | 1n, 1024)) as string;
    const groups = text.replace('1024 bits: ', '').split(' ');
    expect(groups).toHaveLength(128);
    expect(groups[0]).toBe('10000000');
    expect(groups[127]).toBe('00000001');
  });
});

describe('Bits monitor stored form', () => {
  const document = (monitor: object) => ({
    tool: 'words',
    version: 2,
    sheets: [
      {
        id: 'calc',
        displayName: 'Calculator A',
        type: 'calculator',
        zoom: 1,
        pan: { x: 0, y: 0 },
        nodes: [
          {
            id: 'num',
            type: 'number',
            x: 0,
            y: 0,
            refId: null,
            int: '0x12',
            intResolution: 32,
            signMap: {},
          },
          monitor,
        ],
        edges: [{ from: { node: 'num', port: 'output' }, to: { node: 'mon', port: 'input' } }],
      },
    ],
  });

  /** Load through the codec and the document store, then save */
  function roundTrip(input: object): unknown {
    const result = parseDocument(input);
    if (!result.success) throw new Error(JSON.stringify(result.error));
    useDocumentStore.getState().load(result.document);
    return JSON.parse(serializeDocument(useDocumentStore.getState().getDocument()));
  }

  beforeEach(() => useDocumentStore.getState().reset());

  it.each([
    ['without formats or sign', { id: 'mon', type: 'monitor', x: 5, y: 6, monitorType: 'bits' }],
    [
      'with formats and sign',
      {
        id: 'mon',
        type: 'monitor',
        x: 5,
        y: 6,
        monitorType: 'bits',
        converters: ['A2', 'F'],
        signed: false,
      },
    ],
    [
      'with empty formats',
      { id: 'mon', type: 'monitor', x: 5, y: 6, monitorType: 'bits', converters: [], signed: true },
    ],
  ])('%s: saved as it was loaded', (_name, monitor) => {
    const input = document(monitor);
    expect(roundTrip(input)).toEqual(input);
  });
});
