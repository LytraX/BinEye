/** The eight colours a chain's card and a frame can take, by the names documents store */
export const COLOUR_NAMES = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const;
export type ColourName = (typeof COLOUR_NAMES)[number];

/** A stored colour, when this build knows it */
export function colourNameOf(value: unknown): ColourName | undefined {
  return COLOUR_NAMES.find(name => name === value);
}
