import { memo, useCallback } from 'react';
import { ColorRGBAKey, ColorRGBAKeys } from '@shared/domain/colors';
import { BitInt } from '@shared/tools/words/bitint';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { ColorCircle, ColorView, ColorSlider } from '@ui/controls/color-controls';
import styles from './color32-mapper.module.scss';

interface Color32MapperProps {
  value: BitInt; // 32-bit BitInt representing RGBA color
  locked: boolean | Partial<Record<ColorRGBAKey, boolean>>; // all channels, or per channel
  onChangeR?: (value: number) => void;
  onChangeG?: (value: number) => void;
  onChangeB?: (value: number) => void;
  onChangeA?: (value: number) => void;
}

function Color32MapperComponent({
  value,
  locked,
  onChangeR,
  onChangeG,
  onChangeB,
  onChangeA,
}: Color32MapperProps) {
  const color = value.getColor32RGBA(0);
  const lockedR = typeof locked === 'boolean' ? locked : !!locked.r;
  const lockedG = typeof locked === 'boolean' ? locked : !!locked.g;
  const lockedB = typeof locked === 'boolean' ? locked : !!locked.b;
  const lockedA = typeof locked === 'boolean' ? locked : !!locked.a;

  const handleRChange = useCallback(
    (r: number | bigint) => {
      if (!lockedR && onChangeR) {
        onChangeR(Number(r));
      }
    },
    [lockedR, onChangeR]
  );

  const handleGChange = useCallback(
    (g: number | bigint) => {
      if (!lockedG && onChangeG) {
        onChangeG(Number(g));
      }
    },
    [lockedG, onChangeG]
  );

  const handleBChange = useCallback(
    (b: number | bigint) => {
      if (!lockedB && onChangeB) {
        onChangeB(Number(b));
      }
    },
    [lockedB, onChangeB]
  );

  const handleAChange = useCallback(
    (a: number | bigint) => {
      if (!lockedA && onChangeA) {
        onChangeA(Number(a));
      }
    },
    [lockedA, onChangeA]
  );

  return (
    <div className={styles.container}>
      <div className={styles.visualsWrapper}>
        <ColorCircle width={100} height={100} r={color.r} g={color.g} b={color.b} a={color.a} />
        <ColorView color={color} />
      </div>
      <div className={styles.inputsWrapper}>
        <CompactNumberInput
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
          locked={lockedR}
          colorPart={ColorRGBAKeys.R}
          colorValue={{ a: 255 }}
          onChange={handleRChange}
        />
        <CompactNumberInput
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
          locked={lockedG}
          colorPart={ColorRGBAKeys.G}
          colorValue={{ a: 255 }}
          onChange={handleGChange}
        />
        <CompactNumberInput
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
          locked={lockedB}
          colorPart={ColorRGBAKeys.B}
          colorValue={{ a: 255 }}
          onChange={handleBChange}
        />
        <CompactNumberInput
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
          locked={lockedA}
          colorPart={ColorRGBAKeys.A}
          colorValue={{ r: color.r, g: color.g, b: color.b }}
          onChange={handleAChange}
        />
      </div>
      <div className={styles.sliders}>
        <ColorSlider
          min={0}
          max={255}
          value={color.r}
          isAlpha={false}
          colorFrom="#000"
          colorTo="#f00"
          disabled={lockedR}
          onChange={handleRChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.g}
          isAlpha={false}
          colorFrom="#000"
          colorTo="#0f0"
          disabled={lockedG}
          onChange={handleGChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.b}
          isAlpha={false}
          colorFrom="#000"
          colorTo="#00f"
          disabled={lockedB}
          onChange={handleBChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.a}
          isAlpha={true}
          colorFrom={`rgba(${color.r}, ${color.g}, ${color.b}, 0)`}
          colorTo={`rgba(${color.r}, ${color.g}, ${color.b}, 1)`}
          disabled={lockedA}
          onChange={handleAChange}
        />
      </div>
    </div>
  );
}

export const Color32Mapper = memo(Color32MapperComponent);
