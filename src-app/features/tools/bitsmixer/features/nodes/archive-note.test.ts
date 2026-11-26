/**
 * Detect's note on List archive and Extract file (task 141 fix 1; 7z and RAR, task 147): every word
 * the hidden Archive format gives has its words on the strip and its hover, and the words are the
 * op's own (its output's tooltip lists them).
 */
import fs from 'node:fs';
import path from 'node:path';
import en from '../../../../../i18n/languages/en/tools/bitsmixer';
import { ARCHIVE_FOUND } from './archive-note';

describe("the archive note's words", () => {
  const texts = en.nodes.archive as {
    formats: Record<string, string>;
    hint: Record<string, string>;
  };

  it('names every format Archive format gives, with a hover', () => {
    for (const found of ARCHIVE_FOUND) {
      expect([found, typeof texts.formats[found]]).toEqual([found, 'string']);
      expect([found, typeof texts.hint[found]]).toEqual([found, 'string']);
    }
  });

  it("is Archive format's own list of words", () => {
    const file = path.join(
      __dirname,
      '../../../../../../src-shared/ops/compress/archive-detect/texts.en.json'
    );
    const tooltip: string = JSON.parse(fs.readFileSync(file, 'utf8')).ports.out.tooltip;
    const words = tooltip.split(/, | or /);
    expect([...words].sort()).toEqual([...ARCHIVE_FOUND].sort());
  });
});
