/**
 * The line of a node's colour. A colour of the table that is a header's ground has a second role for
 * what is drawn in it on another ground: the node's outline, its bar in a list, its frame on the
 * sheet. In the dark mode the two are one value; in the light mode a ground is pale and its line isn't.
 */
import colors from '@config/theme/colors.json';
import { themeCssColor } from './theme';

const keysOf = <T extends object>(group: T) => Object.keys(group) as (keyof T & string)[];

const LINES = new Map([
  ...keysOf(colors.tools.bitsmixer.categories).map(
    name =>
      [
        themeCssColor(`tools.bitsmixer.categories.${name}`),
        themeCssColor(`tools.bitsmixer.categoryLines.${name}`),
      ] as const
  ),
  ...keysOf(colors.nodeCanvas.colours).map(
    name =>
      [
        themeCssColor(`nodeCanvas.colours.${name}`),
        themeCssColor(`nodeCanvas.colourLines.${name}`),
      ] as const
  ),
  [
    themeCssColor('tools.words.sheets.calculator.nodes.link'),
    themeCssColor('tools.words.sheets.number.accent'),
  ] as const,
  [themeCssColor('nodeCanvas.nodes.unknown'), themeCssColor('nodeCanvas.lines.normal')] as const,
  [
    themeCssColor('tools.bitsmixer.nodes.bypassedHeader'),
    themeCssColor('tools.bitsmixer.nodes.bypassedLine'),
  ] as const,
]);

/** The line of a header's colour, both as `themeCssColor` gives them; another colour is its own line */
export function lineOfColour(ground: string): string {
  return LINES.get(ground) ?? ground;
}
