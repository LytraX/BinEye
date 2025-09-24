import { memo, useRef, useState } from 'react';
import { ColorRGBAByteIndexBE } from '@domain/types';
import { useBitsStore } from '../../bits-store';
import styles from './slider.module.scss';

interface SliderProps {
  index: number;
  part: ColorRGBAByteIndexBE;
  min: number;
  max: number;
  value: number;
  isAlpha: boolean;
  colorFrom: string;
  colorTo: string;
}

function SliderComponent({
  index,
  part,
  min,
  max,
  value: inValue,
  isAlpha,
  colorFrom,
  colorTo,
}: SliderProps) {
  const updateColor32 = useBitsStore(state => state.updateColor32);
  const isEditingRef = useRef(false);
  const [value, setValue] = useState(inValue);

  const handleStartEditing = () => {
    isEditingRef.current = true;
  };

  const handleStopEditing = () => {
    isEditingRef.current = false;
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = e => {
    setValue(Number(e.target.value));
    updateColor32(index, part, Number(e.target.value));
  };

  const handleMinPress = () => {
    updateColor32(index, part, min);
  };

  const handleMaxPress = () => {
    updateColor32(index, part, max);
  };

  return (
    <div
      className={styles.container}
      style={
        {
          '--slider-base-color-from': colorFrom,
          '--slider-base-color-to': colorTo,
        } as React.CSSProperties
      }
    >
      <div className={styles.minmax} onPointerDown={handleMinPress}>
        MIN
      </div>
      <div className={styles.sliderContainer}>
        {isAlpha && <div className={styles.trackAlpha} />}
        <div className={styles.track} />
        <input
          className={styles.slider}
          type="range"
          min={min}
          max={max}
          value={isEditingRef.current ? value : inValue}
          onChange={handleChange}
          onPointerDown={handleStartEditing}
          onPointerUp={handleStopEditing}
        />
      </div>
      <div className={styles.minmax} onPointerDown={handleMaxPress}>
        MAX
      </div>
    </div>
  );
}

export const Slider = memo(SliderComponent);
