import colors from '@config/theme/colors.json';

export type ThemeMode = 'light' | 'dark';

export const Theme = {
  colors,
} as const;

export function themeColor(path: string, mode: ThemeMode = 'dark'): string {
  const pathParts = path.split('.');
  const value = pathParts.reduce((obj, part) => obj?.[part] ?? {}, Theme.colors)[mode];

  if (value && typeof value === 'string') {
    return value;
  }

  console.warn(`Theme color not found for path: ${path} and mode: ${mode}`);

  return '';
}
