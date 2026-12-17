import { i18n } from '@i18n';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { addCaseLine } from './library-dialogs';

describe('the add list’s line for each case', () => {
  const t = asTr(i18n.t.bind(i18n));

  it('says what stays when the add writes nothing', () => {
    expect(addCaseLine(t, 'newerInLibrary')).toBe('A newer version is in the library: it stays');
    expect(addCaseLine(t, 'unreadable')).toBe(
      'The library’s copy can’t be read: it stays as it is'
    );
    expect(addCaseLine(t, 'same')).toBe('The library has this version: nothing to write');
  });

  it('says the case alone when the add writes', () => {
    expect(addCaseLine(t, 'add')).toBe('New in the library');
    expect(addCaseLine(t, 'replace')).toBe('Replaces the library’s older version');
    expect(addCaseLine(t, 'bothChanged')).toBe('Changed here and in the library');
  });
});
