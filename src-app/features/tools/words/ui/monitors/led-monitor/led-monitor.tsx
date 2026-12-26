import { memo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import type { LedColor } from '@shared/format/words';
import { themeCssColor } from '@shared/theme/theme';
import chipStyles from '@ui/controls/compact-number/shared/compact-number-input.module.scss';
import styles from './led-monitor.module.scss';

/** The theme colour of an LED's light */
export function ledLightColor(color: LedColor): string {
  return themeCssColor(`tools.words.sheets.calculator.nodes.led.${color}`);
}

interface LedMonitorProps {
  color: LedColor;
  lit: boolean;
  /** What arrived: the width and the value; `null` with no value (the chip shows `?`) */
  chip: { bits: string; value: string } | null;
}

/**
 * An LED: a round lens, lit in its colour or dark, and under it a chip in the compact number
 * views' style with what arrived (`8 BIT | 42`). Built from fills, a border, opacity and an outer
 * shadow, which the export draws (EXPORT.md, "Measure the walker").
 */
function LedMonitorComponent({ color, lit, chip }: LedMonitorProps) {
  const { t } = useTranslation();

  return (
    <div
      className={styles.container}
      style={
        {
          '--led-color': ledLightColor(color),
          '--led-off': themeCssColor('tools.words.sheets.calculator.nodes.led.off'),
          '--led-rim': themeCssColor('tools.words.sheets.calculator.nodes.led.rim'),
        } as React.CSSProperties
      }
    >
      <div
        className={cc([styles.lens, lit && styles.lensLit])}
        role="img"
        aria-label={t(lit ? 'tools.words.nodes.ledLit' : 'tools.words.nodes.ledUnlit')}
      >
        <div className={cc([styles.highlight, lit && styles.highlightLit])} />
      </div>
      <div className={cc([chipStyles.analysis, styles.chip])}>
        <div className={chipStyles.infoContainer}>
          <div className={chipStyles.info}>
            {chip ? (
              <>
                <span>{chip.bits}</span>
                <span>{chip.value}</span>
              </>
            ) : (
              <span>?</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export const LedMonitor = memo(LedMonitorComponent);
