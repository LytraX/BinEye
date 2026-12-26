import colors from '@config/theme/colors.json';

export type ThemeMode = 'light' | 'dark';

type RolesOf<Table, Above extends string = ''> = {
  [Name in keyof Table & string]: Table[Name] extends { dark: string }
    ? `${Above}${Name}`
    : RolesOf<Table[Name], `${Above}${Name}.`>;
}[keyof Table & string];

/** A colour of the table, by its path (`app.text.soft`): a name the table lacks is a type error */
export type ThemeRole = RolesOf<typeof colors>;

/** What a role without a `light` value has in the light mode: nobody has chosen one yet */
const OPEN = '#fff';

/** A table's entry in one mode; undefined where it's a group of others */
function valueOf(entry: Record<string, unknown>, mode: ThemeMode): string | undefined {
  if (typeof entry.dark !== 'string') return undefined;
  return mode === 'light' && typeof entry.light !== 'string' ? OPEN : (entry[mode] as string);
}

/** The colours' key in the app's theme, which begins the name of each one's CSS variable */
export const COLOUR_KEY = 'colour';
const VARIABLE = `--joy-${COLOUR_KEY}-`;

/** A table's colours in one mode, in the table's own groups */
export interface ThemeColours {
  [name: string]: string | ThemeColours;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The whole table in one mode: what the app's theme writes as CSS variables */
export function themeColours(mode: ThemeMode, table: Record<string, unknown> = colors) {
  const colours: ThemeColours = {};
  for (const [name, entry] of Object.entries(table)) {
    if (!isRecord(entry)) continue;
    colours[name] = valueOf(entry, mode) ?? themeColours(mode, entry);
  }
  return colours;
}

/** A colour's value in one mode. For what is shown in the app: `themeCssColor` */
export function themeColor(path: ThemeRole, mode: ThemeMode): string {
  const node = path
    .split('.')
    .reduce<unknown>((obj, part) => (isRecord(obj) ? obj[part] : undefined), colors);
  const value = isRecord(node) ? valueOf(node, mode) : undefined;
  if (value) return value;
  console.warn(`Theme color not found for path: ${path} and mode: ${mode}`);
  return '';
}

/** A colour of the table for CSS: it follows the app's mode by itself, so a constant can hold it */
export function themeCssColor(path: ThemeRole): string {
  return `var(${VARIABLE}${path.replace(/\./g, '-')})`;
}

/** The value of what `themeCssColor` gave, for what can't read a variable; another colour as it is */
export function themeValue(cssColor: string, mode: ThemeMode): string {
  if (!cssColor.startsWith(`var(${VARIABLE}`)) return cssColor;
  const path = cssColor.slice(`var(${VARIABLE}`.length, -1).replace(/-/g, '.');
  return themeColor(path as ThemeRole, mode);
}
