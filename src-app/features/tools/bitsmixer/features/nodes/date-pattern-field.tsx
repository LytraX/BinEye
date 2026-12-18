import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { EdgeField, type EdgeFieldHandle } from '@ui/controls/edge-field/edge-field';
import { historyTyping } from '@/bitsmixer/stores/history';
import { ChoiceChip } from '@/bitsmixer/features/check/choice-chip';
import { legend, presets } from '@shared/tools/bitsmixer/date-pattern-legend';
import styles from './date-pattern-field.module.scss';

export function DatePatternField({
  label,
  value,
  allowAuto,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  allowAuto: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const field = useRef<EdgeFieldHandle>(null);
  const choices = (allowAuto ? ['Auto', ...presets] : presets).map(value => ({
    value,
    label: value,
  }));

  return (
    <div className={styles.root}>
      <EdgeField
        text={value}
        label={label}
        placeholder={t('tools.bitsmixer.datePattern.placeholder')}
        className={styles.value}
        disabled={disabled}
        onConfirm={onChange}
        onTyping={historyTyping}
        handleRef={field}
        frameProps={{ 'data-bm-date-pattern': true }}
        chips={({ text }) => (
          <ChoiceChip
            inPill
            verbatim
            label={t('tools.bitsmixer.datePattern.presets')}
            choices={choices}
            current={text}
            onPick={next => field.current?.set(next)}
            disabled={disabled}
            data="date-presets"
          />
        )}
        details={({ text }) => {
          const { fields, warnings } = legend(text);
          if (!fields.length && !warnings.length) return null;
          return (
            <div className={styles.legend} data-bm-date-legend>
              {fields.map(({ token, meaning }, i) => (
                <span key={i}>
                  <code>{token}</code> {t('tools.bitsmixer.datePattern.fields.' + meaning)}
                </span>
              ))}
              {warnings.map(warning => (
                <span key={warning} className={styles.warning} data-bm-date-warning={warning}>
                  {t('tools.bitsmixer.datePattern.warnings.' + warning)}
                </span>
              ))}
            </div>
          );
        }}
      />
    </div>
  );
}
