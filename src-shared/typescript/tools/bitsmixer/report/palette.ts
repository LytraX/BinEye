import { themeColor, themeCssColor } from '@shared/theme/theme';

/** The highlighter's classes (without `hljs-`) by the colour that draws them */
export const REPORT_CODE_CLASSES = {
  keyword: ['keyword', 'selector-tag', 'doctag'],
  string: ['string', 'regexp', 'char', 'code', 'link'],
  number: ['number'],
  literal: ['literal', 'symbol', 'bullet'],
  comment: ['comment', 'quote'],
  key: [
    'attr',
    'attribute',
    'property',
    'variable',
    'template-variable',
    'selector-class',
    'selector-id',
    'selector-attr',
    'selector-pseudo',
    'name',
    'section',
  ],
  tag: ['tag'],
  title: ['title'],
  builtIn: ['built_in', 'type'],
  meta: ['meta'],
  added: ['addition'],
  removed: ['deletion'],
} as const;
export type ReportCodeColour = keyof typeof REPORT_CODE_CLASSES;

const codeColours = Object.keys(REPORT_CODE_CLASSES) as ReportCodeColour[];
const codeColour = (colour: ReportCodeColour) => `tools.bitsmixer.report.code.${colour}` as const;

/** The preview's code colours, following the app's theme */
export const reportCodeTheme: Record<string, string> = Object.fromEntries(
  codeColours.map(colour => ['--report-code-' + colour, themeCssColor(codeColour(colour))])
);

/** The exported page's colours: its own, whatever the app's theme */
export const reportPalette = {
  fg: '#252733',
  bg: '#fff',
  rule: '#d6d9e3',
  soft: '#f1f3f8',
  link: '#245da3',
  error: '#a52336',
  code: Object.fromEntries(
    codeColours.map(colour => [colour, themeColor(codeColour(colour), 'light')])
  ) as Record<ReportCodeColour, string>,
} as const;
