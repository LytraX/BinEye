/**
 * The example documents the start screen offers (docs/en/architecture/START_SCREEN.md): each is a
 * folder of `library/`, found by a glob, so adding one takes no code.
 */
import { SheetTypes } from '@shared/tools/words/domain/sheet';
import type { Tool } from '@shared/domain/tools';
import type { ThemeMode } from '@shared/theme/theme';

/** What an example is of: a sheet type of Words, or BitsMixer. The order the start screen has them in */
export const EXAMPLE_KINDS = [SheetTypes.Number, SheetTypes.Calculator, 'bitsmixer'] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];

export function toolOfKind(kind: ExampleKind): Tool {
  return kind === 'bitsmixer' ? 'bitsmixer' : 'words';
}

/** `example.json` */
export interface ExampleInfo {
  kind: ExampleKind;
  /** Its place among its kind's, from the lowest */
  order: number;
  /** Shown first, on a card twice as wide */
  featured?: boolean;
  /** The part of its sheet the card's picture shows (scripts/examples/make-pictures.mjs) */
  picture: { x: number; y: number; width: number };
}

/** `texts.en.json` */
export interface ExampleTexts {
  title: string;
  /** What it shows, in one line */
  line: string;
}

export interface Example extends Omit<ExampleInfo, 'picture'>, ExampleTexts {
  /** Its folder's name */
  id: string;
  /** The picture's address in each mode */
  pictures: Record<ThemeMode, string>;
  /** Reads its document, as its tool's format has it */
  load: () => Promise<unknown>;
}

/** The library's files by their path, as the build finds them */
export interface ExampleFiles {
  infos: Record<string, ExampleInfo>;
  texts: Record<string, ExampleTexts>;
  pictures: Record<string, string>;
  documents: Record<string, () => Promise<unknown>>;
}

export function listExamples({ infos, texts, pictures, documents }: ExampleFiles): Example[] {
  const rank = ({ featured, kind, order }: Omit<ExampleInfo, 'picture'>) =>
    (featured ? 0 : 1e6) + EXAMPLE_KINDS.indexOf(kind) * 1e3 + order;
  return Object.entries(infos)
    .map(([path, info]) => {
      const folder = path.replace('/example.json', '');
      return {
        ...info,
        ...texts[`${folder}/texts.en.json`],
        id: folder.slice(folder.lastIndexOf('/') + 1),
        pictures: {
          dark: pictures[`${folder}/picture.png`],
          light: pictures[`${folder}/picture-light.png`],
        },
        load: documents[`${folder}/document.json`],
      };
    })
    .sort((a, b) => rank(a) - rank(b));
}
