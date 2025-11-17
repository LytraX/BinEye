import { memo } from 'react';
import { BitInt } from '@shared/data-access/bitint';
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

  const handleRChange = (r: number) => {
    if (!locked && onChangeR) {
      onChangeR(r);
    }
  };

  const handleGChange = (g: number) => {
    if (!locked && onChangeG) {
      onChangeG(g);
    }
  };

  const handleBChange = (b: number) => {
    if (!locked && onChangeB) {
      onChangeB(b);
    }
  };

  const handleAChange = (a: number) => {
    if (!locked && onChangeA) {
      onChangeA(a);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.visualsWrapper}>
        <ColorCircle width={100} height={100} r={color.r} g={color.g} b={color.b} a={color.a} />
        <ColorView color={color} />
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
