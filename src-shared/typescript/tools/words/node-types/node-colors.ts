/**
 * The nodes' colours, each the theme's own for what the node does: BitsMixer's categories where the
 * two tools mean the same thing, and the number sheets' tabs for a Number Link, whose value is in
 * such a sheet. They are paths, so a colour changed in the theme changes in both places.
 * Table: docs/en/architecture/sheets/calculator/NODE_KINDS.md, "Colours".
 */
import { themeCssColor } from '@shared/theme/theme';

const ACCENTS = {
  number: 'tools.bitsmixer.categories.input',
  numberLink: 'tools.words.sheets.calculator.nodes.link',
  bits: 'tools.bitsmixer.categories.bits',
  math: 'tools.bitsmixer.categories.math',
  mapper: 'tools.bitsmixer.categories.analyse',
  selector: 'tools.bitsmixer.categories.parse',
  composer: 'tools.bitsmixer.categories.format',
  converter: 'tools.bitsmixer.categories.bytes',
  monitor: 'tools.bitsmixer.categories.monitor',
  // A Reroute belongs to the wires: in the minimap it has the sheet's line colour
  reroute: 'tools.bitsmixer.nodes.line',
} as const;

/** A node colour: what its header, frame, sidebar row, minimap box and icon tint are drawn in */
export type NodeColorToken = keyof typeof ACCENTS;

export function nodeAccentColor(token: NodeColorToken): string {
  return themeCssColor(ACCENTS[token]);
}

/** The header's text: dark on the light colours, light on the monitors' dark one */
export function nodeHeaderTextColor(token: NodeColorToken): string {
  return themeCssColor(
    token === 'monitor'
      ? 'tools.bitsmixer.nodes.monitorText'
      : 'tools.words.sheets.calculator.nodes.text'
  );
}
