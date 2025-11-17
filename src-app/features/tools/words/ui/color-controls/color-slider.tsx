import { memo, useRef, useState } from 'react';
import styles from './color-slider.module.scss';

interface ColorSliderProps {
  min: number;
  max: number;
  value: number;
  isAlpha: boolean;
  colorFrom: string;
  colorTo: string;
  onChange: (value: number) => void;
}

function ColorSliderComponent({
  min,
  max,
  value: inValue,
  isAlpha,
  colorFrom,
  colorTo,
  onChange,
}: ColorSliderProps) {
  const isEditingRef = useRef(false);
  const [value, setValue] = useState(inValue);

  const handleStartEditing = () => {
    isEditingRef.current = true;
  };

  const handleStopEditing = () => {
    isEditingRef.current = false;
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = e => {
    const newValue = Number(e.target.value);
    setValue(newValue);
    onChange(newValue);
  };

  const handleMinPress = () => {
    onChange(min);
  };

  const handleMaxPress = () => {
    onChange(max);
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

export const ColorSlider = memo(ColorSliderComponent);
