/**
 * LegacyBackups (legacy-backups.ts): a 1.x backup goes back into an empty untitled document once;
 * every other backup is just dropped.
 */
import { LegacyBackups } from './legacy-backups';

const UNTITLED = 'untitled:/d%3A/ws/Untitled-1.words.bineye';
const FILE = 'file:///d%3A/ws/Saved.words.bineye';
const BACKUP = '{\n  "tool": "words",\n  "version": 1\n}';

describe('LegacyBackups', () => {
  it('restores the backup into an empty untitled document', () => {
    const backups = new LegacyBackups({ [UNTITLED]: BACKUP });
    expect(backups.take(UNTITLED, true, '')).toBe(BACKUP);
  });

  it('restores it only once', () => {
    const backups = new LegacyBackups({ [UNTITLED]: BACKUP });
    backups.take(UNTITLED, true, '');
    expect(backups.take(UNTITLED, true, '')).toBeUndefined();
    expect(backups.size).toBe(0);
  });

  it('drops the backup of an untitled document that has text (hot exit kept it)', () => {
    const backups = new LegacyBackups({ [UNTITLED]: BACKUP });
    expect(backups.take(UNTITLED, true, '{"kept": true}')).toBeUndefined();
    expect(backups.take(UNTITLED, true, '')).toBeUndefined();
  });

  it('drops the backup of a document that is not untitled', () => {
    const backups = new LegacyBackups({ [FILE]: BACKUP });
    expect(backups.take(FILE, false, '')).toBeUndefined();
    expect(backups.size).toBe(0);
  });

  it('keeps the other backups', () => {
    const backups = new LegacyBackups({ [UNTITLED]: BACKUP, [FILE]: BACKUP });
    backups.take(FILE, false, 'text');
    expect(backups.size).toBe(1);
    expect(backups.take(UNTITLED, true, '')).toBe(BACKUP);
  });

  it('has nothing for a document without a backup', () => {
    expect(new LegacyBackups({ [FILE]: BACKUP }).take(UNTITLED, true, '')).toBeUndefined();
  });

  it.each([
    ['no key', undefined],
    ['null', null],
    ['a string', 'text'],
    ['an array', [BACKUP]],
  ])('holds nothing for %s', (_, stored) => {
    expect(new LegacyBackups(stored).size).toBe(0);
  });

  it('skips entries that are not text, and empty texts', () => {
    const backups = new LegacyBackups({
      a: 1,
      b: null,
      c: { text: BACKUP },
      d: '',
      [UNTITLED]: BACKUP,
    });
    expect(backups.size).toBe(1);
  });
});
