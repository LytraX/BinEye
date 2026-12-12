import cc from 'classcat';
import { ColorRGBAKeys } from '@shared/domain/colors';
import styles from './compact-number-input.module.scss';
import { CompactNumberCopy } from './compact-number-copy';

interface CompactNumberColorViewProps {
  colorLabel?: string;
  colorPart?: string;
  colorCssValue: string;
  copyText: string;
}

export function CompactNumberColorView({
  colorLabel,
  colorPart,
  colorCssValue,
  copyText,
}: CompactNumberColorViewProps) {
  return (
    <div
      className={styles.colorView}
      style={{ '--compact-number-input-color-value': colorCssValue } as React.CSSProperties}
    >
      <div className={styles.infoContainer}>
        <div className={styles.info}>
          {colorLabel && <span>{colorLabel}</span>}
          <div
            className={cc([styles.color, colorPart === ColorRGBAKeys.A && styles.colorAlpha])}
            data-export={colorPart === ColorRGBAKeys.A ? 'checkerboard' : undefined}
          >
            <div className={styles.colorValue} />
          </div>
        </div>
        <CompactNumberCopy text={copyText} className={styles.copyButton} />
      </div>
    </div>
  );
}
