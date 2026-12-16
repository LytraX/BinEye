import { jsonFloat, jsonInteger, JsonText, printJson } from './output';

const print = (text: string) => printJson(new JsonText(text));

describe('printJson', () => {
  it('prints what JSON.stringify does, for values without JSON text', () => {
    const value = {
      a: 1,
      b: [true, null, 'x"\n'],
      c: {},
      d: [],
      e: undefined,
      f: { g: [[1], []] },
    };
    expect(printJson(value)).toBe(JSON.stringify(value, null, 2));
  });

  it('keeps the order of members that look like numbers', () => {
    expect(print('{"10":1,"2":2}')).toBe('{\n  "10": 1,\n  "2": 2\n}');
  });

  it('keeps members of one name', () => {
    expect(print('{"a":1,"a":2}')).toBe('{\n  "a": 1,\n  "a": 2\n}');
  });

  it.each([
    // 2^53 - 1 is the last integer before two of them share a double
    ['9007199254740991', '9007199254740991'],
    ['9007199254740992', '"9007199254740992"'],
    ['-9007199254740993', '"-9007199254740993"'],
    ['1e400', '"1e400"'],
    ['0.1', '0.1'],
    ['0.10', '0.10'],
    ['1.50e2', '1.50e2'],
    // 0.1 and 3.14 as C's %.17g writes them
    ['0.10000000000000001', '0.10000000000000001'],
    ['3.1400000000000001', '3.1400000000000001'],
    ['9007199254740993.0', '"9007199254740993.0"'],
    ['0.1234567890123456789', '"0.1234567890123456789"'],
    ['1e-400', '"1e-400"'],
    ['-0', '-0'],
    ['0.000', '0.000'],
  ])('prints the number %s as %s', (number, printed) => {
    expect(print(`[${number}]`)).toBe(`[\n  ${printed}\n]`);
  });

  it('leaves a string with brackets and digits alone', () => {
    const text = String.raw`"{\"a\": [9007199254740993, \\]}"`;
    expect(print(text)).toBe(text);
  });

  it("goes on at its place's indent", () => {
    expect(printJson({ record: new JsonText('{"a":[1,{}]}') })).toBe(
      JSON.stringify({ record: { a: [1, {}] } }, null, 2)
    );
  });
});

describe('numbers', () => {
  it('are text where JSON has none, or readers would round them', () => {
    expect(jsonInteger(2n ** 53n)).toBe('9007199254740992');
    expect(jsonInteger(-5n)).toBe(-5);
    expect([jsonFloat(NaN), jsonFloat(-0), jsonFloat(0.5)]).toEqual(['NaN', '-0', 0.5]);
  });
});
