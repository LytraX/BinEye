import {
  spreadDots,
  wordBlockCenterY,
  wordDotsLayout,
  wordSections,
  WORD_DOT_PITCH,
} from '@shared/tools/words/node-types/selector-integer-words/word-layout';

const PITCH = WORD_DOT_PITCH;

describe('wordSections', () => {
  it('a 64-bit input shows 64, 32, 16 and 8-bit words', () => {
    expect(wordSections(64)).toEqual([
      { wordSize: 64, count: 1, blocksPerRow: 1, rows: 1 },
      { wordSize: 32, count: 2, blocksPerRow: 2, rows: 1 },
      { wordSize: 16, count: 4, blocksPerRow: 4, rows: 1 },
      { wordSize: 8, count: 8, blocksPerRow: 8, rows: 1 },
    ]);
  });

  it('an 8-bit input goes down to 4 bits; a 256-bit input wraps its bytes in rows of 16', () => {
    expect(wordSections(8).map(section => section.wordSize)).toEqual([8, 4]);
    expect(wordSections(256).at(-1)).toEqual({ wordSize: 8, count: 32, blocksPerRow: 16, rows: 2 });
  });
});

describe('wordBlockCenterY', () => {
  it('is the middle of the block row (1 px padding, 22 px blocks, 2 px gaps)', () => {
    const bytes = wordSections(256)[5];
    expect(bytes.wordSize).toBe(8);
    expect(wordBlockCenterY(bytes, 0)).toBe(12);
    expect(wordBlockCenterY(bytes, 15)).toBe(12);
    expect(wordBlockCenterY(bytes, 16)).toBe(36);
  });
});

describe('spreadDots', () => {
  it('dots far enough apart stay where they want to be', () => {
    expect(spreadDots([12, 36, 60])).toEqual([12, 36, 60]);
  });

  it('dots of one row spread around its centre', () => {
    expect(spreadDots([12, 12])).toEqual([12 - PITCH / 2, 12 + PITCH / 2]);
    expect(spreadDots([12, 12, 12])).toEqual([12 - PITCH, 12, 12 + PITCH]);
  });

  it('a spread group pushes into the next one and they spread together', () => {
    // Three dots on row 12 and one on row 36: closer than a pitch, so one group of four
    const ys = spreadDots([12, 12, 12, 36]);
    expect(ys).toHaveLength(4);
    ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBe(PITCH));
    // Centred on the mean of what they wanted
    expect(ys.reduce((a, b) => a + b) / 4).toBe(18);
  });
});

describe('wordDotsLayout', () => {
  const words = [
    { bits: 64, index: 0 },
    { bits: 32, index: 0 },
    { bits: 32, index: 1 },
    { bits: 16, index: 2 },
    { bits: 8, index: 1 },
    { bits: 8, index: 7 },
  ];

  it('each shown word sits at its block; words sharing a row spread and their section makes room', () => {
    const layout = wordDotsLayout(wordSections(64), words);

    expect(layout.hidden).toEqual([]);
    expect(layout.sections.get(64)).toEqual({
      dots: [{ key: '64-0', y: 12 }],
      marginTop: 0,
      marginBottom: 0,
    });
    expect(layout.sections.get(16)?.dots).toEqual([{ key: '16-2', y: 12 }]);
    // Two 32-bit words in one row: half a pitch above and below its centre; 4 px more room above
    // and below the 24 px canvas so the group (a pitch per dot) stays inside the section
    expect(layout.sections.get(32)).toEqual({
      dots: [
        { key: '32-0', y: 4 },
        { key: '32-1', y: 20 },
      ],
      marginTop: 4,
      marginBottom: 4,
    });
    // The words keep the output order within their section
    expect(layout.sections.get(8)?.dots.map(dot => dot.key)).toEqual(['8-1', '8-7']);
  });

  it('a word the input is too narrow for falls back below the blocks, one row each, in output order', () => {
    // A 16-bit input: the 64 and 32-bit words and byte 7 don't exist
    const layout = wordDotsLayout(wordSections(16), words);

    // Only byte 1 is shown (word 2 of 16 bits doesn't exist for 16 bits either)
    expect([...layout.sections.keys()]).toEqual([8]);
    expect(layout.sections.get(8)?.dots).toEqual([{ key: '8-1', y: 12 }]);
    expect(layout.hidden).toEqual([
      { key: '64-0', y: PITCH * 0.5 },
      { key: '32-0', y: PITCH * 1.5 },
      { key: '32-1', y: PITCH * 2.5 },
      { key: '16-2', y: PITCH * 3.5 },
      { key: '8-7', y: PITCH * 4.5 },
    ]);
    expect(layout.hiddenHeight).toBe(PITCH * 5);
  });

  it('without an input every word falls back', () => {
    const layout = wordDotsLayout([], words);
    expect(layout.sections.size).toBe(0);
    expect(layout.hidden.map(dot => dot.key)).toEqual(words.map(w => `${w.bits}-${w.index}`));
  });

  it('no selected words, no dots', () => {
    expect(wordDotsLayout(wordSections(64), [])).toEqual({
      sections: new Map(),
      hidden: [],
      hiddenHeight: 0,
    });
  });
});
