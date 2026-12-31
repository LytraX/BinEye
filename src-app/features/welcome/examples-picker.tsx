import { useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EXAMPLE_KINDS, examples, type Example, type ExampleKind } from '@features/examples';
import { Segmented } from '@ui/controls/segmented/segmented';
import { useThemeMode } from '@ui/theme-mode';
import { accentStyle } from './kind-appearance';
import styles from './welcome.module.scss';

const kinds = EXAMPLE_KINDS.filter(kind => examples.some(example => example.kind === kind));

export function ExamplesPicker({ onOpen }: { onOpen: (example: Example) => void }) {
  const { t } = useTranslation();
  const mode = useThemeMode();
  const [filter, setFilter] = useState<ExampleKind | 'all'>('all');
  const shown = examples.filter(({ kind }) => filter === 'all' || kind === filter);

  return (
    <section aria-labelledby="start-examples">
      <div className={styles.sectionHead}>
        <h2 id="start-examples">{t('startScreen.examples')}</h2>
        <Segmented
          label={t('startScreen.examples')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('startScreen.allKinds') },
            ...kinds.map(kind => ({ value: kind, label: t(`startScreen.kinds.${kind}.title`) })),
          ]}
        />
      </div>
      <div className={styles.examples}>
        {shown.map(example => (
          <button
            key={example.id}
            type="button"
            // Among its own kind alone, a wide card would leave a row of one
            className={cc([styles.card, example.featured && filter === 'all' && styles.wide])}
            style={accentStyle(example.kind)}
            data-start-example={example.id}
            onClick={() => onOpen(example)}
          >
            {/* The title under it says what it is */}
            <img className={styles.picture} src={example.pictures[mode]} alt="" decoding="async" />
            <span className={styles.cardText}>
              <span className={styles.title}>{example.title}</span>
              <span className={styles.line}>{example.line}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
