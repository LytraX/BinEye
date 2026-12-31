/**
 * The light colours can be read: every text of the table is at least 4.5 to 1 on each ground it's
 * drawn on, and every line that says something 3 to 1. See-through colours are laid over the ground
 * first. A new role for a text or a line goes in here with its grounds.
 */
import colors from '@config/theme/colors.json';
import { lineOfColour } from '@shared/theme/node-lines';
import { themeColor, themeCssColor, themeValue, type ThemeRole } from '@shared/theme/theme';
import { appTheme } from './app-theme';

type Rgba = [r: number, g: number, b: number, a: number];

function rgba(color: string): Rgba {
  if (color.startsWith('#')) {
    const digits = color.slice(1);
    const hex = digits.length < 6 ? [...digits].map(d => d + d).join('') : digits;
    const part = (i: number) => parseInt(hex.slice(i, i + 2) || 'ff', 16);
    return [part(0), part(2), part(4), part(6) / 255];
  }
  const [r, g, b, a = '1'] = color.match(/[\d.]+%?/g) ?? [];
  return [Number(r), Number(g), Number(b), a.endsWith('%') ? parseFloat(a) / 100 : Number(a)];
}

function over([r, g, b, a]: Rgba, ground: Rgba): Rgba {
  const mix = (top: number, under: number) => top * a + under * (1 - a);
  return [mix(r, ground[0]), mix(g, ground[1]), mix(b, ground[2]), 1];
}

function luminance([r, g, b]: Rgba): number {
  const [x, y, z] = [r, g, b].map(value => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}

const { palette } = appTheme.colorSchemes.light;
const JOY = {
  surface: palette.background.surface,
  level1: palette.background.level1,
  popup: palette.background.popup,
};
type JoyGround = keyof typeof JOY;
type Ground = ThemeRole | JoyGround | '#fff';

/** Joy's grounds are variables of its own shades, with the shade's value behind the comma */
const plain = (color: string) => /,\s*([^,()]+)\)+$/.exec(color)?.[1] ?? color;
const isJoy = (ground: Ground): ground is JoyGround => ground in JOY;
const valueOf = (ground: Ground) =>
  isJoy(ground) ? plain(JOY[ground]) : ground === '#fff' ? ground : themeColor(ground, 'light');

/** Grounds from the top one down, each see-through one laid over the next */
function laid(grounds: Ground | readonly Ground[]): Rgba {
  return [grounds]
    .flat()
    .map(ground => rgba(valueOf(ground)))
    .reduceRight((under, top) => over(top, under), [255, 255, 255, 1] satisfies Rgba);
}

function contrast(color: string, grounds: Ground | readonly Ground[]): number {
  const ground = laid(grounds);
  const [light, dark] = [luminance(over(rgba(color), ground)), luminance(ground)].sort(
    (a, b) => b - a
  );
  return (light + 0.05) / (dark + 0.05);
}

const NODE = 'tools.bitsmixer.nodes.background';
const SHEET = 'tools.bitsmixer.sheet.background';
const VIEW = 'tools.bitsmixer.hex.view';
const PAGE = 'app.toolGround';
const AT = {
  app: ['#fff', 'surface', 'level1', PAGE],
  node: [NODE, 'level1'],
} satisfies Record<string, Ground[]>;

/** A text and what it's drawn on: a list in the list is grounds over each other */
const TEXTS: Partial<Record<ThemeRole, readonly (Ground | readonly Ground[])[]>> = {
  'app.text.bright': ['app.choice.ground', ...AT.app],
  'app.text.value': AT.app,
  'app.text.soft': AT.app,
  'app.text.label': AT.app,
  'app.text.muted': AT.app,
  'app.text.faint': AT.app,
  'app.text.trace': [NODE, VIEW, ['app.row.selected', NODE]],
  'app.accent.control': [...AT.app, 'app.choice.ground'],
  'app.choice.text': ['app.choice.ground'],
  'app.status.error': [...AT.app, ['tools.bitsmixer.marks.badGround', VIEW]],
  'app.status.errorPale': [
    'tools.bitsmixer.sheet.noticeGround',
    ...AT.app,
    ['tools.bitsmixer.path.badGround', NODE],
  ],
  'app.status.problem': AT.app,
  'app.status.notice': AT.app,
  'app.status.warning': AT.app,
  'app.field.editText': ['app.field.editGround', ...AT.app],
  'app.field.invalidText': [...AT.app, ['app.field.invalidGround', NODE]],
  'app.field.spinText': [['app.field.spinPressed', NODE]],
  'app.field.chosenText': ['level1'],
  'app.pin.on': [['app.pin.hoverGround', NODE]],
  'app.menu.secondaryText': ['popup', 'surface'],
  'app.bits.text': [NODE, PAGE],
  'app.bits.setText': ['app.bits.set', 'tools.words.wordsSelector.chosen'],
  'app.snackbar.text': ['app.snackbar.warningGround', 'app.snackbar.errorGround'],
  'app.snackbar.successText': ['app.snackbar.successGround'],
  'app.sideBar.chosenText': ['app.sideBar.chosenGround'],
  'app.settings.chosenText': ['app.settings.chosen'],
  'nodeCanvas.nodes.text': ['nodeCanvas.nodes.unknown'],
  'nodeCanvas.connections.label': [NODE, SHEET],
  'nodeCanvas.lines.normal': [NODE],
  'tools.words.number.index': [
    ['tools.words.number.headerCell', 'tools.words.number.headerGround'],
  ],
  'tools.words.number.bits': [['tools.words.number.headerCell', 'tools.words.number.headerGround']],
  'tools.words.number.word': [['tools.words.number.headerCell', 'tools.words.number.headerGround']],
  'tools.words.number.colorText': [
    ['tools.words.number.headerCell', 'tools.words.number.headerGround'],
  ],
  'tools.words.number.label': [PAGE, 'tools.words.number.focusedGround'],
  'tools.words.number.labelFocused': ['tools.words.number.focusedGround'],
  'tools.words.number.altered': [PAGE, 'tools.words.number.inputFocusedGround'],
  'tools.words.number.colorValue': [PAGE],
  'tools.words.number.inputText': ['tools.words.number.inputGround'],
  'tools.words.number.inputFocusedText': ['tools.words.number.inputFocusedGround'],
  'tools.words.number.operation': ['tools.words.number.focusedGround', PAGE],
  'tools.words.number.tool': ['tools.words.number.focusedGround', PAGE],
  'tools.words.minimap.text': ['tools.words.minimap.block'],
  'tools.words.minimap.focusedText': [['tools.words.minimap.focusedBlock', PAGE]],
  'tools.words.float.text': [
    'tools.words.float.sign',
    'tools.words.float.exponent',
    'tools.words.float.mantissa',
  ],
  'tools.words.wordsSelector.count': [NODE],
  'tools.bitsmixer.sheet.hintText': [SHEET],
  'tools.bitsmixer.nodes.monitorText': ['tools.bitsmixer.categories.monitor'],
  'tools.bitsmixer.nodes.bypassedText': ['tools.bitsmixer.nodes.bypassedHeader'],
  'tools.bitsmixer.hex.offset': [VIEW, NODE],
  'tools.bitsmixer.hex.byte': [VIEW, NODE, ['tools.bitsmixer.hex.selection', VIEW]],
  'tools.bitsmixer.hex.zero': [VIEW],
  'tools.bitsmixer.hex.ascii': [VIEW],
  'tools.bitsmixer.hex.hoverText': [['tools.bitsmixer.hex.hover', VIEW]],
  'tools.bitsmixer.check.passed': AT.node,
  'tools.bitsmixer.check.failed': AT.node,
  'tools.bitsmixer.check.notChecked': [NODE],
  'tools.bitsmixer.diff.removed': [
    ['tools.bitsmixer.diff.removedGround', VIEW],
    ['tools.bitsmixer.diff.removedMark', 'tools.bitsmixer.diff.removedGround', VIEW],
  ],
  'tools.bitsmixer.diff.added': [
    ['tools.bitsmixer.diff.addedGround', VIEW],
    ['tools.bitsmixer.diff.addedMark', 'tools.bitsmixer.diff.addedGround', VIEW],
  ],
  'tools.bitsmixer.diff.fold': [['tools.bitsmixer.diff.foldGround', VIEW]],
  'tools.bitsmixer.entropy.axis': [NODE],
  'tools.bitsmixer.report.error': [NODE],
  'tools.bitsmixer.path.text': [NODE, ['tools.bitsmixer.edit.ground', NODE]],
  'tools.bitsmixer.path.stopText': [['tools.bitsmixer.path.stopGround', NODE]],
  'tools.bitsmixer.marks.slot': [['tools.bitsmixer.marks.slotGround', VIEW]],
  'tools.bitsmixer.marks.pattern': [
    VIEW,
    'level1',
    ['tools.bitsmixer.marks.refusedGround', 'app.field.editGround'],
  ],
  'tools.bitsmixer.chainBar.text': ['level1', '#fff'],
  'tools.bitsmixer.chainBar.moreText': ['level1', '#fff'],
  'tools.bitsmixer.chainBar.hoverText': [['tools.bitsmixer.chainBar.hoverGround', 'level1']],
  'tools.bitsmixer.chainBar.stepperText': ['level1'],
};

/** Lines, marks and shapes that say something */
const LINES: Partial<Record<ThemeRole, readonly (Ground | readonly Ground[])[]>> = {
  'app.accent.line': AT.app,
  'app.choice.line': AT.app,
  'app.status.warningLine': [NODE, 'surface'],
  'app.field.editLine': [NODE],
  'app.field.editFocusLine': [NODE],
  'app.field.invalidLine': [NODE],
  'app.field.caret': ['app.field.editGround', VIEW],
  'app.channels.red': [NODE],
  'app.channels.green': [NODE],
  'app.channels.blue': [NODE],
  'app.channels.alpha': [NODE],
  'nodeCanvas.connections.transmitter': [NODE, SHEET],
  'nodeCanvas.connections.receiver': [NODE, SHEET],
  'nodeCanvas.connections.mapper': [NODE, SHEET],
  'nodeCanvas.connections.invalid': [NODE, SHEET],
  'nodeCanvas.connections.active': [NODE],
  'nodeCanvas.connections.hover': [NODE, SHEET],
  'nodeCanvas.lines.normal': [SHEET],
  'nodeCanvas.junction.line': [SHEET],
  'tools.words.sheets.number.accent': [SHEET, 'surface'],
  'tools.words.sheets.calculator.accent': ['surface'],
  'tools.words.sheets.calculator.lines.normal': [SHEET],
  'tools.words.sheets.calculator.lines.invalid': [SHEET],
  'tools.words.sheets.calculator.nodes.selected': [SHEET],
  'tools.words.sheets.calculator.nodes.led.rim': [NODE],
  'tools.bitsmixer.sheet.accent': ['surface'],
  'tools.bitsmixer.nodes.line': [SHEET],
  'tools.bitsmixer.nodes.selected': [SHEET],
  'tools.bitsmixer.nodes.fieldFocusLine': [NODE],
  'tools.bitsmixer.hex.caret': [VIEW],
  'tools.bitsmixer.check.focus': [NODE],
  'tools.bitsmixer.entropy.bar': [NODE],
  'tools.bitsmixer.entropy.selected': [NODE],
  'tools.bitsmixer.edit.line': [NODE],
  'tools.bitsmixer.tree.match': [NODE],
};

/** What isn't as strong as asked for, each `role on ground: ratio` */
function weak(pairs: typeof TEXTS, least: number): string[] {
  return Object.entries(pairs).flatMap(([role, grounds]) =>
    grounds
      .map(ground => ({
        ground,
        ratio: contrast(themeColor(role as ThemeRole, 'light'), ground),
      }))
      .filter(({ ratio }) => ratio < least)
      .map(({ ground, ratio }) => `${role} on ${String(ground)}: ${ratio.toFixed(2)}`)
  );
}

const CATEGORIES = Object.keys(
  colors.tools.bitsmixer.categories
) as (keyof typeof colors.tools.bitsmixer.categories)[];
const COLOURS = Object.keys(
  colors.nodeCanvas.colours
) as (keyof typeof colors.nodeCanvas.colours)[];

describe('in the light mode', () => {
  it('a text can be read on its ground', () => {
    expect(weak(TEXTS, 4.5)).toEqual([]);
  });

  it('a value in a tree and the code in a report can be read', () => {
    const tree = Object.keys(colors.tools.bitsmixer.tree).filter(
      name => !/Line$|Ground$|Hover$|atch$/.test(name)
    ) as 'key'[];
    const code = Object.keys(colors.tools.bitsmixer.report.code) as 'key'[];
    const texts = Object.fromEntries([
      ...tree.map(name => [`tools.bitsmixer.tree.${name}`, [NODE, ['app.row.selected', NODE]]]),
      ...code.map(name => [`tools.bitsmixer.report.code.${name}`, [NODE, 'level1']]),
    ]);
    expect(Object.keys(texts).length).toBeGreaterThan(15);
    expect(weak(texts, 4.5)).toEqual([]);
  });

  it('a line that says something is seen', () => {
    expect(weak(LINES, 3)).toEqual([]);
  });

  it("a node's title can be read on its header, and its outline is seen on the sheet", () => {
    const headers = [
      ...CATEGORIES.map(name => `tools.bitsmixer.categories.${name}` as const),
      ...COLOURS.map(name => `nodeCanvas.colours.${name}` as const),
      'tools.words.sheets.calculator.nodes.link' as const,
      'nodeCanvas.nodes.unknown' as const,
    ];
    const text = themeColor('tools.bitsmixer.nodes.text', 'light');
    for (const header of headers) {
      expect([header, contrast(text, header) >= 4.5]).toEqual([header, true]);
      const line = themeValue(lineOfColour(themeCssColor(header)), 'light');
      expect([header, contrast(line, SHEET) >= 3, contrast(line, NODE) >= 3]).toEqual([
        header,
        true,
        true,
      ]);
    }
  });

  it("a frame's title can be read on its bar", () => {
    const words = rgba(plain(palette.text.primary));
    for (const name of COLOURS) {
      const colour = rgba(themeColor(`nodeCanvas.colourLines.${name}`, 'light'));
      const sheet = laid(SHEET);
      // As frame-layer.module.scss mixes them
      const [r, g, b] = colour;
      const bar = over([r, g, b, 0.14], over([r, g, b, 0.07], sheet));
      const title = over([r, g, b, 0.85], words);
      const [light, dark] = [luminance(bar), luminance(title)];
      expect([name, (light + 0.05) / (dark + 0.05) >= 4.5]).toEqual([name, true]);
    }
  });
});
