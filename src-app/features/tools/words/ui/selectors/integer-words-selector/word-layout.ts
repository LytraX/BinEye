/**
 * Integer Words selector layout, without React or the DOM: the word sections an input shows, where
 * a word's block sits in its section canvas, and where the output dots of the selected words go.
 */

export interface WordSection {
  wordSize: number;
  count: number;
  blocksPerRow: number;
  rows: number;
}

/** A word: `bits` wide, `index` from the least significant end */
export interface Word {
  bits: number;
  index: number;
}

export const WORDS_BLOCK_HEIGHT = 22;
export const WORDS_BLOCK_GAP = 2;
export const WORDS_CANVAS_PADDING_X = 2;
export const WORDS_CANVAS_PADDING_Y = 1;
const MAX_BLOCKS_PER_ROW = 16;

/** Vertical distance between neighbouring output dots (a dot and its label fit) */
export const WORD_DOT_PITCH = 16;

export function getWordsSectionCanvasHeight(section: WordSection): number {
  return (
    WORDS_CANVAS_PADDING_Y * 2 +
    WORDS_BLOCK_HEIGHT * section.rows +
    WORDS_BLOCK_GAP * (section.rows - 1)
  );
}

/** The sections an input of `resolution` bits shows: the whole value, then halves down to 8 bits (4 for 8 bits) */
export function wordSections(resolution: number): WordSection[] {
  const result: WordSection[] = [{ wordSize: resolution, count: 1, blocksPerRow: 1, rows: 1 }];

  const minWordSize = resolution === 8 ? 4 : 8;
  let currentSize = resolution / 2;
  let iterations = 0;
  const maxIterations = 10;

  while (currentSize >= minWordSize && iterations < maxIterations) {
    iterations++;
    const count = Math.floor(resolution / currentSize);

    let blocksPerRow = Math.min(count, MAX_BLOCKS_PER_ROW);
    if (blocksPerRow > 1) {
      blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
    }

    result.push({
      wordSize: currentSize,
      count,
      blocksPerRow,
      rows: Math.ceil(count / blocksPerRow),
    });
    currentSize = currentSize / 2;
  }

  return result;
}

/** Vertical centre of word `index`'s block in its section canvas */
export function wordBlockCenterY(section: WordSection, index: number): number {
  const row = Math.floor(index / section.blocksPerRow);
  return (
    WORDS_CANVAS_PADDING_Y + row * (WORDS_BLOCK_HEIGHT + WORDS_BLOCK_GAP) + WORDS_BLOCK_HEIGHT / 2
  );
}

/**
 * Spread positions (ascending) so neighbours are at least `pitch` apart. Positions that would be
 * closer form a group, centred on the mean of what they wanted: a lone dot stays where it wants
 * to be, two dots of one row sit half a pitch above and below the row's centre.
 */
export function spreadDots(wanted: readonly number[], pitch = WORD_DOT_PITCH): number[] {
  const groups: { first: number; count: number; sum: number; top: number }[] = [];

  wanted.forEach((y, index) => {
    groups.push({ first: index, count: 1, sum: y, top: y });
    // Merge with the group above while they overlap
    while (groups.length > 1) {
      const last = groups[groups.length - 1];
      const previous = groups[groups.length - 2];
      if (previous.top + previous.count * pitch <= last.top) break;
      previous.count += last.count;
      previous.sum += last.sum;
      const firstWanted = previous.sum / previous.count;
      previous.top = firstWanted - ((previous.count - 1) * pitch) / 2;
      groups.pop();
    }
  });

  return groups.flatMap(group =>
    Array.from({ length: group.count }, (_, k) => group.top + k * pitch)
  );
}

export interface WordDot {
  /** The word, keyed `<bits>-<index>` */
  key: string;
  /** Dot centre, in px from the top of its section canvas (or of the hidden words' area) */
  y: number;
}

export interface SectionDots {
  dots: WordDot[];
  /** Extra space above and below the canvas, so a spread group doesn't reach the next section */
  marginTop: number;
  marginBottom: number;
}

export interface WordDotsLayout {
  /** The dots of the shown words, by section (`wordSize`) */
  sections: Map<number, SectionDots>;
  /**
   * Selected words that aren't shown (the input is narrower than the word, or there is no
   * input): one row each, in output order, in an area below the sections
   */
  hidden: WordDot[];
  hiddenHeight: number;
}

/**
 * Where the dots of the selected words go. `selected` is in output order (largest words first,
 * then from the least significant), which is also the order of the sections and of their blocks.
 * A shown word's dot sits at its block's height (spread when several share a row); the others
 * go below the blocks.
 */
export function wordDotsLayout(
  sections: readonly WordSection[],
  selected: readonly Word[],
  pitch = WORD_DOT_PITCH
): WordDotsLayout {
  const result: WordDotsLayout = { sections: new Map(), hidden: [], hiddenHeight: 0 };
  const isShown = (word: Word, section: WordSection) =>
    word.bits === section.wordSize && word.index >= 0 && word.index < section.count;

  for (const section of sections) {
    const words = selected.filter(word => isShown(word, section));
    if (words.length === 0) continue;

    const ys = spreadDots(
      words.map(word => wordBlockCenterY(section, word.index)),
      pitch
    );
    const height = getWordsSectionCanvasHeight(section);
    result.sections.set(section.wordSize, {
      dots: words.map((word, i) => ({ key: `${word.bits}-${word.index}`, y: ys[i] })),
      marginTop: Math.max(0, pitch / 2 - ys[0]),
      marginBottom: Math.max(0, ys[ys.length - 1] + pitch / 2 - height),
    });
  }

  const hidden = selected.filter(word => !sections.some(section => isShown(word, section)));
  result.hidden = hidden.map((word, i) => ({
    key: `${word.bits}-${word.index}`,
    y: (i + 0.5) * pitch,
  }));
  result.hiddenHeight = hidden.length * pitch;

  return result;
}
