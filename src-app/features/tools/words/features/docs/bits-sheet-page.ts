/** The bits sheet's page: its operations, formats and rows as tables, from the list the app uses */
import { BitIntAvailableResolutions } from '@shared/domain/blocks';
import { heading, type Block, type Inline } from '@shared/docs/body';
import type { DocSheet } from '@shared/docs/nodes-reference';
import { fill } from '@shared/docs/texts';
import { blockTypeCaption } from '@utils/string';
import {
  BITS_SHEET_FORMATS,
  BITS_SHEET_OPERATIONS,
  BITS_SHEET_ROWS,
  operationNameKey,
} from '../bitnum/bits-sheet-items';
import type { WordsTexts } from './words-of';

/** A name as the app writes it, kept on one line: its spaces don't break */
const code = (text: string): Inline => ({
  kind: 'code',
  children: [text.replace(/ /g, '\u00a0')],
});

export interface Picture {
  src: string;
  width: number;
  height: number;
}

export function bitsSheetPage({ t, docs }: WordsTexts, picture: Picture): DocSheet {
  const { title, line, width, operations, formats, rows, buttons, ...texts } = docs.bitsSheet;
  const table = (
    id: string,
    { title, text, head }: typeof operations,
    cells: Inline[][][]
  ): Block[] => [
    heading(id, title),
    { kind: 'paragraph', children: [text] },
    { kind: 'table', head: head.map(word => [word]), rows: cells },
  ];
  const formatName = (id: (typeof BITS_SHEET_FORMATS)[number]['id']) => texts.formatTexts[id].name;
  const widths = BitIntAvailableResolutions.map(String);
  return {
    name: 'bits-sheet',
    title,
    line,
    search: {
      aliases: texts.aliases,
      words: [
        ...BITS_SHEET_OPERATIONS.flatMap(id => [t(operationNameKey(id)), buttons[id]]),
        ...BITS_SHEET_FORMATS.map(({ id }) => formatName(id)),
      ],
    },
    groups: [],
    body: [
      {
        kind: 'component',
        name: 'Picture',
        data: { ...picture, caption: texts.picture },
      },
      heading('width', width.title),
      {
        kind: 'paragraph',
        children: [
          fill(width.text, {
            widths: fill(texts.widths, {
              others: widths.slice(0, -1).join(', '),
              last: widths[widths.length - 1],
            }),
          }),
        ],
      },
      ...table(
        'operations',
        operations,
        BITS_SHEET_OPERATIONS.map(id => [
          [t(operationNameKey(id))],
          [code(buttons[id])],
          [texts.operationTexts[id]],
        ])
      ),
      ...table(
        'formats',
        formats,
        BITS_SHEET_FORMATS.map(({ id, options }) => [
          [formatName(id)],
          [
            options.length === 1
              ? code(options[0])
              : fill(texts.basesSpan, { first: options[0], last: options[options.length - 1] }),
          ],
          [texts.formatTexts[id].description],
        ])
      ),
      ...table(
        'rows',
        rows,
        BITS_SHEET_ROWS.map(id => [
          [texts.rowTexts[id].name],
          [code(id === 'integer' ? texts.integerRow : blockTypeCaption(id, 32))],
          [texts.rowTexts[id].description],
        ])
      ),
    ],
  };
}
