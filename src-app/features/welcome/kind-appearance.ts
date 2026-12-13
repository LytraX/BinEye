import type { CSSProperties } from 'react';
import BitsMixerIcon from '@assets/bitsmixericon.svg?react';
import WordsIcon from '@assets/wordsicon.svg?react';
import { themeCssColor } from '@shared/theme/theme';
import type { Tool } from '@shared/domain/tools';
import type { ExampleKind } from '@features/examples';
import { sheetAccent } from '@/words/features/surface/sheet-appearance';

/** The colours the tools' tab strips give their sheets */
const kindAccent: Record<ExampleKind, string> = {
  ...sheetAccent,
  bitsmixer: themeCssColor('tools.bitsmixer.sheet.accent'),
};

/** A button's or a card's colour, for its styles */
export function accentStyle(kind: ExampleKind): CSSProperties {
  return { '--kind-accent': kindAccent[kind] } as CSSProperties;
}

export const toolIcon: Record<Tool, typeof WordsIcon> = {
  words: WordsIcon,
  bitsmixer: BitsMixerIcon,
};
