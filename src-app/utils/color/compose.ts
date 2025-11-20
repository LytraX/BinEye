import { RGBA } from '@shared/domain/colors';

export function composePartialRGBAColor(colors: Partial<RGBA>, defaultValue?: number): string {
  const r = colors.r ?? defaultValue ?? 0;
  const g = colors.g ?? defaultValue ?? 0;
  const b = colors.b ?? defaultValue ?? 0;
  const a = (colors.a ?? defaultValue ?? 0) / 255;

  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
