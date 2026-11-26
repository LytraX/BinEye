import { FORMAT, STYLE, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import { literalOf, rowQueries, stringLiteral } from './row-queries';

const enc = (s: string) => new TextEncoder().encode(s);
/** An item of a kind, as a format and a style wrote it (JSON by default) */
const item = (kind: RecordItem['kind'], format: number = FORMAT.json, style = 0) => ({
  kind,
  format,
  style,
  count: 0,
});

describe("a Tree monitor's row's queries (task 121)", () => {
  it('this value, all like this per index (innermost first) and all', () => {
    const steps = [{ name: 'users' }, { index: 3 }, { name: 'tags' }, { index: 0 }];
    expect(rowQueries(steps, "'x'").map(q => [q.kind, q.expression])).toEqual([
      ['value', '$.users[3].tags[0]'],
      ['like', '$.users[3].tags[*]'],
      ['like', '$.users[*].tags[0]'],
      ['likeAll', '$.users[*].tags[*]'],
      // The row is inside users[3], an object: filtered by its value at `.tags[0]`
      ['where', "$.users[?@.tags[0] == 'x']"],
      ['whereBelow', "$.users[?@.tags[0] == 'x'].tags[0]"],
    ]);
  });

  it("filters the array by a member's value, then with the row's own path below it", () => {
    const steps = [{ name: 'users' }, { index: 3 }, { name: 'role' }];
    const qs = rowQueries(steps, literalOf(item('string'), enc('"admin"')));
    expect(qs.map(q => q.expression)).toEqual([
      '$.users[3].role',
      '$.users[*].role',
      "$.users[?@.role == 'admin']",
      "$.users[?@.role == 'admin'].role",
      '$..role',
    ]);
    expect(qs.find(q => q.kind === 'where')?.values).toEqual({ member: 'role', value: "'admin'" });
    expect(qs.find(q => q.kind === 'like')?.values).toEqual({ array: '$.users' });
  });

  it('writes a name that needs quoting in brackets, with its escapes', () => {
    const steps = [{ name: 'a b' }, { index: 0 }, { name: "it's" }];
    expect(rowQueries(steps, literalOf(item('number'), enc('1e2'))).map(q => q.expression)).toEqual(
      [
        "$['a b'][0]['it\\'s']",
        "$['a b'][*]['it\\'s']",
        "$['a b'][?@['it\\'s'] == 1e2]",
        "$['a b'][?@['it\\'s'] == 1e2]['it\\'s']",
        "$..['it\\'s']",
      ]
    );
  });

  it("offers no Where for a container, and none outside an array's object", () => {
    expect(rowQueries([{ name: 'a' }, { name: 'b' }], "'x'").map(q => q.kind)).toEqual([
      'value',
      'named',
    ]);
    expect(rowQueries([{ name: 'list' }, { index: 2 }], null).map(q => q.kind)).toEqual([
      'value',
      'like',
    ]);
    expect(literalOf(item('object'), enc('{}'))).toBeNull();
  });

  it('writes a string literal in single quotes with its escapes', () => {
    expect(stringLiteral('it\'s a "q"\n\\')).toBe("'it\\'s a \"q\"\\n\\\\'");
    expect(literalOf(item('string'), enc('"tab\\there \\u00e9"'))).toBe("'tab\\there é'");
    expect(literalOf(item('true'), enc('true'))).toBe('true');
  });

  it("writes YAML's and TOML's values as JSONPath's literals (task 124)", () => {
    expect(literalOf(item('string', FORMAT.yaml), enc('plain text'))).toBe("'plain text'");
    expect(literalOf(item('string', FORMAT.yaml, STYLE.single), enc("'it''s'"))).toBe("'it\\'s'");
    expect(literalOf(item('number', FORMAT.yaml), enc('0x1F'))).toBe('31');
    expect(literalOf(item('number', FORMAT.yaml), enc('.inf'))).toBeNull();
    expect(literalOf(item('true', FORMAT.yaml), enc('True'))).toBe('true');
    expect(literalOf(item('null', FORMAT.yaml), enc('~'))).toBe('null');
    expect(literalOf(item('number', FORMAT.toml), enc('1_000'))).toBe('1000');
    expect(literalOf(item('string', FORMAT.toml, STYLE.single), enc("'C:\\x'"))).toBe("'C:\\\\x'");
  });
});
