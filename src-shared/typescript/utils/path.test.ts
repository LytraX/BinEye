import { baseName } from './path';

describe('baseName', () => {
  it('is the last part of a path, with either separator', () => {
    expect(baseName('d:\\ws\\a.words.bineye')).toBe('a.words.bineye');
    expect(baseName('/ws/a.words.bineye')).toBe('a.words.bineye');
    expect(baseName('a.words.bineye')).toBe('a.words.bineye');
  });

  it('keeps a path with nothing after its last separator', () => {
    expect(baseName('C:\\')).toBe('C:\\');
  });
});
