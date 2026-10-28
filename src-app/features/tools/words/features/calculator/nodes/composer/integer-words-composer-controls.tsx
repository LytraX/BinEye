import React from 'react';
import { Option, Select } from '@mui/joy';
import { useTranslation } from '@i18n';
import { COMPOSER_WORD_BITS, COMPOSER_WORD_COUNTS } from '@shared/format/document';
import type { ComposerWordBits, ComposerWordCount } from '@shared/tools/words/domain/nodes';
import {
  ComposerWords,
  composerOutputBits,
  isComposerWordsValid,
} from '../../node-types/composer-integer-words/words';
import styles from './composer-node.module.scss';

interface IntegerWordsComposerControlsProps {
  words: ComposerWords;
  onChange: (change: Partial<ComposerWords>) => void;
}

/**
 * The Integer Words Composer's settings: `[2 ▾] words × [32 bits ▾]` and the output width. An
 * option whose product would be over 1024 bits is disabled, so a choice never changes the other
 */
function IntegerWordsComposerControlsComponent({
  words,
  onChange,
}: IntegerWordsComposerControlsProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.words}>
      <div className={styles.wordsRow}>
        <Select<ComposerWordCount>
          size="sm"
          className={styles.select}
          value={words.wordCount}
          aria-label={t('tools.words.nodes.integerWordsComposer.wordCount')}
          onChange={(_event, wordCount) => wordCount !== null && onChange({ wordCount })}
        >
          {COMPOSER_WORD_COUNTS.map(wordCount => (
            <Option
              key={wordCount}
              value={wordCount}
              disabled={!isComposerWordsValid({ ...words, wordCount })}
            >
              {wordCount}
            </Option>
          ))}
        </Select>
        <span>{t('tools.words.nodes.integerWordsComposer.words')}</span>
        <span>×</span>
        <Select<ComposerWordBits>
          size="sm"
          className={styles.select}
          value={words.wordBits}
          aria-label={t('tools.words.nodes.integerWordsComposer.wordBits')}
          onChange={(_event, wordBits) => wordBits !== null && onChange({ wordBits })}
        >
          {COMPOSER_WORD_BITS.map(wordBits => (
            <Option
              key={wordBits}
              value={wordBits}
              disabled={!isComposerWordsValid({ ...words, wordBits })}
            >
              {t('tools.words.nodes.integerWordsComposer.bits', { bits: wordBits })}
            </Option>
          ))}
        </Select>
      </div>
      <div className={styles.wordsOutput}>
        {t('tools.words.nodes.integerWordsComposer.output', { bits: composerOutputBits(words) })}
      </div>
    </div>
  );
}

export const IntegerWordsComposerControls = React.memo(IntegerWordsComposerControlsComponent);
