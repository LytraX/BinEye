import React from 'react';
import { useTranslation } from 'react-i18next';
import { Option, Select } from '@mui/joy';
import type { LedColor } from '@shared/format/words';
import { ledLightColor } from '@/words/ui/monitors/led-monitor/led-monitor';
import { LED_COLOR_CHOICES } from '@shared/tools/words/node-types/monitor-led/model';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import styles from './monitor-node.module.scss';

/** A colour's swatch and name, in the list and as the picked value */
const ColorChoice: React.FC<{ color: LedColor }> = ({ color }) => {
  const { t } = useTranslation();
  return (
    <span className={styles.ledChoice}>
      <span className={styles.ledSwatch} style={{ backgroundColor: ledLightColor(color) }} />
      {t(`tools.words.nodes.ledColors.${color}`)}
    </span>
  );
};

/**
 * The LED's colour picker (MONITOR.md, "LED Monitor"): the Joy `Select` the Integer Words composer
 * and the width operations use, in their borderless look, with a swatch beside each name
 */
export const LedColorSelect: React.FC<{
  color: LedColor;
  onColor: (color: LedColor) => void;
}> = ({ color, onColor }) => {
  const { t } = useTranslation();

  return (
    <Select<LedColor>
      size="sm"
      className={selectStyles.select}
      value={color}
      aria-label={t('tools.words.nodes.ledColor')}
      renderValue={option => (option === null ? null : <ColorChoice color={option.value} />)}
      onChange={(_event, next) => next !== null && onColor(next)}
    >
      {LED_COLOR_CHOICES.map(choice => (
        <Option key={choice} value={choice}>
          <ColorChoice color={choice} />
        </Option>
      ))}
    </Select>
  );
};
