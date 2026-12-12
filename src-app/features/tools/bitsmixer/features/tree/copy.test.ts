/** The copy helpers (copy.ts): what Copy value, Copy as JSON and Copy key give */
import { jsonText, lastName, valueText } from './copy';

const bytes = (s: string) => new TextEncoder().encode(s);
/** JSON's escape of a UTF-16 unit, as text (a backslash, u, four hex digits) */
const u = (hex: string) => `${'\\'}u${hex}`;
const BS = '\\';

describe('copying from the tree', () => {
  it('a string unescaped, as the text pin gives it: \\n, é, a surrogate pair, a lone one', () => {
    const json = `"a${BS}nb ${u('00e9')} ${u('d83d')}${u('de00')} ${BS}/ ${BS}""`;
    const [e, smile] = [String.fromCodePoint(0xe9), String.fromCodePoint(0x1f600)];
    expect(valueText(bytes(json))).toBe(`a\nb ${e} ${smile} / "`);
    expect(valueText(bytes(`"x${u('d800')}y"`))).toBe(`x${String.fromCodePoint(0xfffd)}y`);
  });

  it('a number as written, a literal, a container as its JSON', () => {
    expect(valueText(bytes('123456789012345678901234567890'))).toBe(
      '123456789012345678901234567890'
    );
    expect(valueText(bytes('1.50e3'))).toBe('1.50e3');
    expect(valueText(bytes('null'))).toBe('null');
    const nested = `{"a": [1, {"b": "c${u('00e9')}"}], "d": {}}`;
    expect(valueText(bytes(nested))).toBe(nested);
  });

  it('as JSON: the exact source bytes, escapes kept', () => {
    const json = `"a${BS}n${u('00e9')}"`;
    expect(jsonText(bytes(json))).toBe(json);
  });

  it('a path’s last name: dotted, quoted either way, escapes read; none after an index', () => {
    expect(lastName('$.subject')).toBe('subject');
    expect(lastName('$.users[?@.id==42].name')).toBe('name');
    expect(lastName("$['a b']")).toBe('a b');
    expect(lastName(`$['it${BS}'s']`)).toBe("it's");
    expect(lastName(`$["q${BS}"x"]`)).toBe('q"x');
    expect(lastName(`$['${u('00e9')}']`)).toBe(String.fromCodePoint(0xe9));
    expect(lastName('$.users[1]')).toBeNull();
    expect(lastName('$.users[*]')).toBeNull();
  });
});
