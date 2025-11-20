import { memo, useCallback } from 'react';
import { ColorRGBAKeys } from '@shared/domain/colors';
import { BitInt } from '@shared/data-access/bitint';
import { CompactNumberInput } from '../../compact-number/compact-number-input';
import { ColorCircle, ColorView, ColorSlider } from '../../color-controls';
import styles from './color32-mapper.module.scss';

interface Color32MapperProps {
  value: BitInt; // 32-bit BitInt representing RGBA color
  locked: boolean;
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

  const handleRChange = useCallback(
    (r: number | bigint) => {
      if (!locked && onChangeR) {
        onChangeR(Number(r));
      }
    },
    [locked, onChangeR]
  );

  const handleGChange = useCallback(
    (g: number | bigint) => {
      if (!locked && onChangeG) {
        onChangeG(Number(g));
      }
    },
    [locked, onChangeG]
  );

  const handleBChange = useCallback(
    (b: number | bigint) => {
      if (!locked && onChangeB) {
        onChangeB(Number(b));
      }
    },
    [locked, onChangeB]
  );

  const handleAChange = useCallback(
    (a: number | bigint) => {
      if (!locked && onChangeA) {
        onChangeA(Number(a));
      }
    },
    [locked, onChangeA]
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
          onChange={handleRChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.g}
          isAlpha={false}
          colorFrom="#000"
          colorTo="#0f0"
          onChange={handleGChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.b}
          isAlpha={false}
          colorFrom="#000"
          colorTo="#00f"
          onChange={handleBChange}
        />
        <ColorSlider
          min={0}
          max={255}
          value={color.a}
          isAlpha={true}
          colorFrom={`rgba(${color.r}, ${color.g}, ${color.b}, 0)`}
          colorTo={`rgba(${color.r}, ${color.g}, ${color.b}, 1)`}
          onChange={handleAChange}
        />
      </div>
    </div>
  );
}

export const Color32Mapper = memo(Color32MapperComponent);
