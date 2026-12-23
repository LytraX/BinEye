import type { CSSProperties } from 'react';

/** A selected node's outline, the same for every kind; a dot has its own `radius` */
export const selectedOutline = (color: string, radius = '9px'): CSSProperties => ({
  outline: `1.5px solid ${color}`,
  outlineOffset: '3px',
  borderRadius: radius,
});
