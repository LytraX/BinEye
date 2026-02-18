import { memo } from 'react';
import { ColorRGBAKeys } from '@shared/domain/colors';
import { BitInt } from '@shared/data-access/bitint';
import { CompactNumberView } from '../../compact-number/compact-number-view';
import { ColorCircle, ColorView } from '../../color-controls';
import styles from './color-monitor.module.scss';

interface ColorMonitorProps {
  value: BitInt | null;
}

function ColorMonitorComponent({ value }: ColorMonitorProps) {
  // If no value or value is not at least 32 bits, show empty state
  if (!value || value.getResolution() < 32) {
    return <div className={styles.empty}>No color data</div>;
  }

  // Get the first 32-bit color block
  const color = value.getColor32RGBA(0);

  return (
    <div className={styles.container}>
      <div className={styles.visualsWrapper}>
        <ColorCircle width={100} height={100} r={color.r} g={color.g} b={color.b} a={color.a} />
        <ColorView color={color} />
      </div>
      <div className={styles.inputsWrapper}>
        <CompactNumberView
          type="integer"
          base={10}
          intValue={BigInt(color.r)}
          bits={8}
          signed={false}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth={80}
          showColor
          colorLabel="R"
          colorPart={ColorRGBAKeys.R}
          colorValue={{ a: 255 }}
        />
        <CompactNumberView
          type="integer"
          base={10}
          intValue={BigInt(color.g)}
          bits={8}
          signed={false}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth={80}
          showColor
          colorLabel="G"
          colorPart={ColorRGBAKeys.G}
          colorValue={{ a: 255 }}
        />
        <CompactNumberView
          type="integer"
          base={10}
          intValue={BigInt(color.b)}
          bits={8}
          signed={false}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth={80}
          showColor
          colorLabel="B"
          colorPart={ColorRGBAKeys.B}
          colorValue={{ a: 255 }}
        />
        <CompactNumberView
          type="integer"
          base={10}
          intValue={BigInt(color.a)}
          bits={8}
          signed={false}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth={80}
          showColor
          colorLabel="A"
          colorPart={ColorRGBAKeys.A}
          colorValue={{ r: color.r, g: color.g, b: color.b }}
        />
      </div>
    </div>
  );
}

export const ColorMonitor = memo(ColorMonitorComponent);
