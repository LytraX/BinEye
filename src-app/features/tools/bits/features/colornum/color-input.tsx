import { memo, useRef, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import cc from 'classcat';
import { validateCssColor } from '@utils/color/validate';
import { convertToRgb } from '@utils/color/convert';
import { useBitsStore } from '@/bits/stores/bits-store';
import styles from './color-input.module.scss';

export interface NumberMethods {
  selectFocus: () => void;
}

interface ColorInputProps {
  index: number;
  value: string;
  hasAlpha: boolean;
}

function ColorInputComponent({ index, value: inValue, hasAlpha }: ColorInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(inValue);
  const [isEditing, setIsEditing] = useState(false);
  const updateColor32 = useBitsStore(state => state.updateColor32);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Enter':
        e.preventDefault();

        // eslint-disable-next-line no-case-declarations
        const validation = validateCssColor(value);

        if (validation.isValid === false) {
          enqueueSnackbar(validation.error, {
            variant: 'warning',
          });

          return;
        }

        // eslint-disable-next-line no-case-declarations
        const { r, g, b } = convertToRgb(validation.type, validation.values);
        // eslint-disable-next-line no-case-declarations
        const a = validation.alpha !== null ? Math.round(validation.alpha * 255) : 1;

        setIsEditing(false);
        updateColor32(
          index,
          {
            r,
            g,
            b,
            a,
            alpha: validation.alpha !== null ? validation.alpha : hasAlpha ? 1 : 0,
          },
          validation.alpha !== null ? hasAlpha : false
        );
        break;
      case 'Escape':
        if (isEditing) {
          setIsEditing(false);
          setValue(inValue);
        }
        break;
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setValue(e.target.value);
    setIsEditing(true);
  };

  const handleFocus = () => {
    inputRef.current?.select();
  };

  const handleBlur = () => {
    if (isEditing) {
      setIsEditing(false);
      setValue(inValue);
    }
  };

  return (
    <input
      ref={inputRef}
      className={cc([
        styles.input,
        {
          [styles.inputAltered]: isEditing,
        },
      ])}
      type="text"
      value={isEditing ? value : inValue}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  );
}

export const ColorInput = memo(ColorInputComponent);
