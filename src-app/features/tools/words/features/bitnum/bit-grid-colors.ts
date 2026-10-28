/**
 * The bit grid's theme colours, read from the CSS once per bits view rather than with
 * `getComputedStyle` on every draw. The set-bit colour is per block and comes as a prop.
 */
import { createContext } from 'react';

export interface BitGridColors {
  borderColor: string;
  fontColor: string;
  bitBgColor: string;
}

/** Read the colours a grid inherits at `element` */
export function readBitGridColors(element: Element): BitGridColors {
  const styles = getComputedStyle(element);

  return {
    borderColor: styles.getPropertyValue('--control-border-color')?.trim() || '#555',
    fontColor: styles.getPropertyValue('--color')?.trim() || '#ddd',
    bitBgColor: styles.getPropertyValue('--bitnum-bit-bg-color')?.trim() || 'transparent',
  };
}

/**
 * A reader that reads the colours at the first grid drawn and returns the same colours after.
 * The app has one (dark) theme; a theme switch would create a new reader.
 */
export function createBitGridColorsReader(): (element: Element) => BitGridColors {
  let colors: BitGridColors | null = null;
  return element => (colors ??= readBitGridColors(element));
}

/** Provided by the bits sheet; without a provider every draw reads the colours */
export const BitGridColorsContext =
  createContext<(element: Element) => BitGridColors>(readBitGridColors);
