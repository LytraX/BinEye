import cc from 'classcat';
import { TbClipboard as ClipboardIcon } from 'react-icons/tb';
import { ColorRGBAKeys } from '@shared/domain/colors';
import styles from './compact-number-input.module.scss';

interface CompactNumberColorViewProps {
  colorLabel?: string;
  colorPart?: string;
  colorCssValue: string;
  onClipboardCopy: () => void;
}

export function CompactNumberColorView({
  colorLabel,
  colorPart,
  colorCssValue,
  onClipboardCopy,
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
        <div className={styles.copyButton} onClick={onClipboardCopy} data-export="skip">
          <ClipboardIcon />
        </div>
      </div>
    </div>
  );
}
