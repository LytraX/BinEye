import colors from '@config/theme/colors.json';

export type ThemeMode = 'light' | 'dark';

export const Theme = {
  colors,
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function themeColor(path: string, mode: ThemeMode = 'dark'): string {
  const pathParts = path.split('.');
  const node = pathParts.reduce<unknown>(
    (obj, part) => (isRecord(obj) ? obj[part] : undefined) ?? {},
    Theme.colors
  );
  const value = isRecord(node) ? node[mode] : undefined;

  if (value && typeof value === 'string') {
    return value;
  }

  console.warn(`Theme color not found for path: ${path} and mode: ${mode}`);

  return '';
}

export function themeCssColor(path: string): string {
  return `light-dark(${themeColor(path, 'light')}, ${themeColor(path, 'dark')})`;
}
