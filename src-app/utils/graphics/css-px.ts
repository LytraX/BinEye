/** A computed CSS length in px, 0 when the style has none (`normal`, `auto`, unset) */
export const cssPx = (value: string): number => parseFloat(value) || 0;
