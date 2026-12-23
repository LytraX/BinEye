import { memo, useState, useEffect } from 'react';
import cc from 'classcat';
import styles from './color-slider.module.scss';

interface ColorSliderProps {
  min: number;
  max: number;
  value: number;
  isAlpha: boolean;
  colorFrom: string;
  colorTo: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

function ColorSliderComponent({
  min,
  max,
  value: inValue,
  isAlpha,
  colorFrom,
  colorTo,
  disabled = false,
  onChange,
}: ColorSliderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState(inValue);

  // Sync internal state with prop when not editing
  useEffect(() => {
    if (!isEditing) {
      setValue(inValue);
    }
  }, [inValue, isEditing]);

  const handleStartEditing = () => {
    setIsEditing(true);
  };

  const handleStopEditing = () => {
    setIsEditing(false);
  };

  const handleChange: React.ChangeEventHandler<HTMLInputElement> = e => {
    const newValue = Number(e.target.value);
    setValue(newValue);
    onChange(newValue);
  };

  const handleMinPress = () => {
    if (!disabled) onChange(min);
  };

  const handleMaxPress = () => {
    if (!disabled) onChange(max);
  };

  return (
    <div
      className={cc([styles.container, { [styles.disabled]: disabled }])}
      style={
        {
          '--slider-base-color-from': colorFrom,
          '--slider-base-color-to': colorTo,
        } as React.CSSProperties
      }
    >
      <div className={styles.minmax} data-node-control onPointerDown={handleMinPress}>
        MIN
      </div>
      <div className={styles.sliderContainer}>
        {isAlpha && <div className={styles.trackAlpha} data-export="checkerboard" />}
        <div className={styles.track} />
        <input
          className={styles.slider}
          type="range"
          min={min}
          max={max}
          value={isEditing ? value : inValue}
          disabled={disabled}
          onChange={handleChange}
          onPointerDown={handleStartEditing}
          onPointerUp={handleStopEditing}
        />
      </div>
      <div className={styles.minmax} data-node-control onPointerDown={handleMaxPress}>
        MAX
      </div>
    </div>
  );
}

export const ColorSlider = memo(ColorSliderComponent);
