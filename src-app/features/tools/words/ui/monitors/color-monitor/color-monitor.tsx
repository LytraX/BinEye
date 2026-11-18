import { memo } from 'react';
import { ColorRGBAKeys, RGBAColor } from '@shared/domain/colors';
import { CompactNumberView } from '@ui/controls/compact-number/compact-number-view';
import { ColorCircle, ColorView } from '@ui/controls/color-controls';
import styles from './color-monitor.module.scss';

interface ColorMonitorProps {
  /** The input's first 32-bit color */
  color: RGBAColor;
}

function ColorMonitorComponent({ color }: ColorMonitorProps) {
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
