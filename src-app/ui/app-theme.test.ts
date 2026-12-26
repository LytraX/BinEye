import colors from '@config/theme/colors.json';
import { themeColor, themeCssColor, themeValue } from '@shared/theme/theme';
import { appTheme } from './app-theme';

type Entry = { dark?: string; light?: string } & { [name: string]: unknown };

function paths(table: Entry, at: string[] = []): string[] {
  return Object.entries(table).flatMap(([name, entry]) => {
    const colour = entry as Entry;
    return typeof colour.dark === 'string'
      ? [[...at, name].join('.')]
      : paths(colour, [...at, name]);
  });
}

const all = paths(colors as unknown as Entry);

describe("the app's colours", () => {
  it.each(['dark', 'light'] as const)('are all in the theme, in %s', mode => {
    const { css } = appTheme.generateCssVars(mode);
    for (const path of all) {
      const name = themeCssColor(path).slice('var('.length, -1);
      expect([path, css[name]]).toEqual([path, themeColor(path, mode)]);
    }
  });

  it('have a value in both modes and a name that is a variable', () => {
    expect(all.length).toBeGreaterThan(100);
    for (const path of all) {
      expect(path).toMatch(/^[a-zA-Z0-9]+(\.[a-zA-Z0-9]+)+$/);
      expect(themeColor(path, 'dark')).not.toBe('');
      expect(themeColor(path, 'light')).not.toBe('');
    }
  });

  it('are found again from their variable', () => {
    const colour = themeCssColor('tools.bitsmixer.sheet.accent');
    expect(themeValue(colour, 'dark')).toBe('#64c4f6');
    expect(themeValue(colour, 'light')).toBe('#0878ab');
    expect(themeValue('#123456', 'light')).toBe('#123456');
  });
});
