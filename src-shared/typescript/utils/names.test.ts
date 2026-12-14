import { cleanName, NAME_MAX, nameProblem, numberedName, sameName } from './names';

describe('a name', () => {
  it('is kept without spaces around it, its letters composed', () => {
    expect(cleanName('  Key \t')).toBe('Key');
    expect(cleanName('Cafe\u0301')).toBe('Café');
  });

  it('takes any character but control characters and line breaks', () => {
    for (const name of ['Key (hex)', 'AES/GCM', 'a=b@c', 'Κλειδί', '鍵', '🔑 key', '\'"<b>'])
      expect(nameProblem(name)).toBeNull();
    for (const name of ['a\nb', 'a\tb', 'a\u0000b', 'a\u0085b', 'a\u2028b', 'a\u2029b'])
      expect(nameProblem(name)).toBe('nameControl');
  });

  it('is at most 64 characters, an emoji being one', () => {
    expect(nameProblem('x'.repeat(NAME_MAX))).toBeNull();
    expect(nameProblem('🔑'.repeat(NAME_MAX))).toBeNull();
    expect(nameProblem('x'.repeat(NAME_MAX + 1))).toBe('nameLong');
  });

  it('is another in another case, and the same in another composition', () => {
    expect(sameName('Key', 'key')).toBe(false);
    expect(sameName('Café', 'Cafe\u0301')).toBe(true);
  });

  it('gets a number when the app gives a taken one', () => {
    expect(numberedName('Key', [])).toBe('Key');
    expect(numberedName('Key', ['key'])).toBe('Key');
    expect(numberedName('Key', ['Key'])).toBe('Key 2');
    expect(numberedName('Key', ['Key', 'Key 2', 'Key 4'])).toBe('Key 3');
    expect(numberedName('Cafe\u0301', ['Café'])).toBe('Cafe\u0301 2');
    const long = numberedName('🔑'.repeat(NAME_MAX), ['🔑'.repeat(NAME_MAX)]);
    expect([...long]).toHaveLength(NAME_MAX);
    expect(long.endsWith(' 2')).toBe(true);
  });
});
