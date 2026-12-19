import { readFixtureJson } from '@shared/format/test-utils';
import { CalculatorSheetV2, NumberSheetV2, serializeDocument } from '@shared/format/words';
import { useDocumentStore } from './document-store';
import { createNumberSheet } from '@shared/tools/words/edit/sheets';
import { parseFixture } from './format-test-utils';

const store = () => useDocumentStore.getState();
const sheet = <T>(id: string) => store().sheets[id] as T;

beforeEach(() => store().reset());

describe('document store', () => {
  it('load replaces the state with the document as the codec returns it; getDocument gives it back', () => {
    const document = parseFixture('feature-calculator/document.words.bineye');
    store().load(document);
    expect(store().sheetOrder).toEqual(['sheetN0000000000000001', 'sheetC0000000000000002']);
    expect(store().getDocument()).toEqual(document);

    store().load(parseFixture('1.5.4/document.words.bineye'));
    expect(store().sheetOrder).toEqual(['sheetA0000000000000001', 'sheetB0000000000000002']);
    expect(store().sheets).not.toHaveProperty('sheetC0000000000000002');
  });

  it('holds plain, frozen data', () => {
    store().load(parseFixture('feature-calculator/document.words.bineye'));
    const number = sheet<NumberSheetV2>('sheetN0000000000000001');
    expect(typeof number.int).toBe('bigint');
    expect(Object.isFrozen(number)).toBe(true);
    expect(Object.isFrozen(sheet<CalculatorSheetV2>('sheetC0000000000000002').nodes[0])).toBe(true);
  });

  it('an action that changes nothing keeps the state', () => {
    store().load(parseFixture('1.5.4/document.words.bineye'));
    const before = store().sheets;
    store().renameSheet('sheetA0000000000000001', 'Number A');
    store().setNumberValue('sheetA0000000000000001', 0x1122334455667788n);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    store().setNumberValue('missing', 1n);
    expect(store().sheets).toBe(before);
    warn.mockRestore();
  });

  it('an action changes only its sheet', () => {
    store().load(parseFixture('feature-calculator/document.words.bineye'));
    const calculator = sheet<CalculatorSheetV2>('sheetC0000000000000002');
    store().setNumberValue('sheetN0000000000000001', 5n);
    expect(sheet<NumberSheetV2>('sheetN0000000000000001').int).toBe(5n);
    expect(sheet('sheetC0000000000000002')).toBe(calculator);

    store().moveNode('sheetC0000000000000002', 'n32', 10, 20);
    const moved = sheet<CalculatorSheetV2>('sheetC0000000000000002');
    expect(moved.nodes.find(n => n.id === 'n32')).toMatchObject({ x: 10, y: 20 });
    // Unchanged nodes and the edges keep their identity
    expect(moved.nodes.find(n => n.id === 'and')).toBe(calculator.nodes.find(n => n.id === 'and'));
    expect(moved.edges).toBe(calculator.edges);
  });

  it('an action for the wrong sheet type does nothing', () => {
    store().load(parseFixture('feature-calculator/document.words.bineye'));
    const before = store().sheets;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    store().setNumberValue('sheetC0000000000000002', 1n);
    store().moveNode('sheetN0000000000000001', 'n32', 1, 1);
    expect(store().sheets).toBe(before);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('sheet list actions', () => {
    store().addSheet(createNumberSheet('a', 'Number A'));
    store().addSheet(createNumberSheet('b', 'Number B'));
    store().moveSheet('b', 0);
    expect(store().sheetOrder).toEqual(['b', 'a']);
    store().renameSheet('a', 'Renamed');
    expect(store().sheets.a.displayName).toBe('Renamed');
    store().removeSheet('b');
    expect(
      store()
        .getDocument()
        .sheets.map(s => s.id)
    ).toEqual(['a']);
  });

  it('number sheet actions', () => {
    store().addSheet(createNumberSheet('a', 'Number A'));
    store().setNumberValue('a', 0xff00ff00n);
    store().setNumberLowBits('a', 0x11n, 8);
    expect(sheet<NumberSheetV2>('a').int).toBe(0xff00ff11n);
    store().setNumberResolution('a', 16);
    expect(sheet<NumberSheetV2>('a')).toMatchObject({ int: 0xff11n, intResolution: 16 });
    store().setNumberSigns('a', { '0:16': true });
    store().setNumberDefinitionVisible('a', 'integer', 8, false);
    store().setNumberFormats('a', ['A2']);
    expect(sheet<NumberSheetV2>('a')).toMatchObject({
      signMap: { '0:16': true },
      numberDefinitions: [
        { type: 'integer', bits: 16, visible: true },
        { type: 'integer', bits: 8, visible: false },
        { type: 'color32', bits: 32, visible: true },
      ],
      converters: ['A2'],
    });
  });

  it('Bit Range actions: add (with a new id), edit, remove; no-op edits keep the state', () => {
    const name = 'edge-cases/v2-bit-range.words.bineye';
    store().load(parseFixture(name));
    const before = store().sheets;
    const ranges = () =>
      (
        sheet<CalculatorSheetV2>('calculatorA').nodes.find(n => n.id === 'range') as {
          ranges: { id: string; start: number; length: number }[];
        }
      ).ranges;

    store().setBitRange('calculatorA', 'range', 'lowByte', { start: 0, length: 8 });
    store().removeBitRange('calculatorA', 'range', 'gone');
    expect(store().sheets).toBe(before);

    store().addBitRange('calculatorA', 'range');
    const added = ranges()[3];
    expect(added).toMatchObject({ start: 40, length: 16 });
    expect(added.id).toMatch(/^[\w-]{21}$/);

    store().setBitRange('calculatorA', 'range', 'lowByte', { start: 4 });
    expect(ranges()[0]).toEqual({ id: 'lowByte', start: 4, length: 8 });
    store().removeBitRange('calculatorA', 'range', 'lowByte');
    expect(ranges().map(r => r.id)).toEqual(['bit31', 'past', added.id]);
    expect(sheet<CalculatorSheetV2>('calculatorA').edges.some(e => e.from.port === 'lowByte')).toBe(
      false
    );
  });

  it('a Bit Range document survives load -> save byte for byte, and an old node without ranges too', () => {
    const name = 'edge-cases/v2-bit-range.words.bineye';
    store().load(parseFixture(name));
    expect(serializeDocument(store().getDocument())).toBe(
      JSON.stringify(readFixtureJson(name), null, 2)
    );
    store().load(parseFixture('feature-calculator/document.words.bineye'));
    const range = sheet<CalculatorSheetV2>('sheetC0000000000000002').nodes.find(
      n => n.id === 'range'
    );
    expect(range).not.toHaveProperty('ranges');
  });

  it('composers and converters survive load -> save byte for byte, with or without a subtype', () => {
    for (const name of [
      'edge-cases/v2-composer-converter.words.bineye',
      'edge-cases/v2-unknown-node-type.words.bineye',
    ]) {
      store().load(parseFixture(name));
      expect(serializeDocument(store().getDocument())).toBe(
        JSON.stringify(readFixtureJson(name), null, 2)
      );
    }
  });

  it('Integer Words Composer words: only the changed field is written; dropped inputs lose their edges', () => {
    const name = 'edge-cases/v2-composer-converter.words.bineye';
    store().load(parseFixture(name));
    const before = store().sheets;
    const node = (id: string) =>
      sheet<CalculatorSheetV2>('calculatorA').nodes.find(n => n.id === id);
    const joinEdges = () =>
      sheet<CalculatorSheetV2>('calculatorA').edges.filter(e => e.to.node === 'join');

    // Unchanged (the stored defaults included) or over 1024 bits: the state is kept
    store().setComposerWords('calculatorA', 'join', { wordBits: 32, wordCount: 2 });
    store().setComposerWords('calculatorA', 'joinOld', { wordBits: 32 });
    store().setComposerWords('calculatorA', 'join', { wordBits: 512, wordCount: 4 });
    expect(store().sheets).toBe(before);

    // `joinOld` was stored without its fields: a count change writes only `wordCount`
    store().setComposerWords('calculatorA', 'joinOld', { wordCount: 4 });
    expect(node('joinOld')).toEqual({
      id: 'joinOld',
      type: 'composer',
      x: 400,
      y: 250,
      composerType: 'integer-words',
      wordCount: 4,
    });
    expect(serializeDocument(store().getDocument())).toContain(
      '"composerType": "integer-words",\n          "wordCount": 4'
    );

    // A size change keeps both of `join`'s edges; 4 words and back to 2 drops only input-3's
    store().setComposerWords('calculatorA', 'join', { wordBits: 16 });
    expect(joinEdges().map(e => e.to.port)).toEqual(['input-0', 'input-1']);
    store().setComposerWords('calculatorA', 'join', { wordCount: 4 });
    store().connect(
      'calculatorA',
      { node: 'lo', port: 'output' },
      { node: 'join', port: 'input-3' }
    );
    store().setComposerWords('calculatorA', 'join', { wordCount: 2 });
    expect(joinEdges().map(e => e.to.port)).toEqual(['input-0', 'input-1']);
    expect(node('join')).toMatchObject({ wordBits: 16, wordCount: 2 });
  });

  it('Switch and LED: load -> save byte for byte; the edit actions write `on` and `ledColor`', () => {
    const name = 'edge-cases/v2-switch-led.words.bineye';
    store().load(parseFixture(name));
    expect(serializeDocument(store().getDocument())).toBe(
      JSON.stringify(readFixtureJson(name), null, 2)
    );
    const node = (id: string) =>
      sheet<CalculatorSheetV2>('calculatorA').nodes.find(n => n.id === id);
    const before = store().sheets;
    store().setSwitchNodeOn('calculatorA', 'on', true);
    store().setLedMonitorColor('calculatorA', 'ledGreen', 'green');
    expect(store().sheets).toBe(before);

    store().setSwitchNodeOn('calculatorA', 'off', true);
    expect(node('off')).toEqual({ id: 'off', type: 'switch', x: 0, y: 150, on: true });
    store().setLedMonitorColor('calculatorA', 'ledGreen', 'blue');
    store().setLedMonitorColor('calculatorA', 'ledRed', 'green');
    expect(node('ledGreen')).toMatchObject({ ledColor: 'blue' });
    expect(node('ledRed')).not.toHaveProperty('ledColor');
    const written = JSON.parse(serializeDocument(store().getDocument())).sheets[0];
    expect(written.nodes.find((n: { id: string }) => n.id === 'ledGreen').ledColor).toBe('blue');
    expect(written.edges).toHaveLength(8);
  });

  it('a load -> save round trip through the store writes the expected v2 fixture', () => {
    store().load(parseFixture('feature-calculator/document.words.bineye'));
    expect(JSON.parse(serializeDocument(store().getDocument()))).toEqual(
      readFixtureJson('v2/feature-calculator/document.words.bineye')
    );
  });
});
