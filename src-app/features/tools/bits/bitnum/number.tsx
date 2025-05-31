import { memo, useEffect, useImperativeHandle, useState } from 'react';
import cc from 'classcat';
import { BitIntResolution } from '@data-access/bitint';
import styles from './number.module.scss';
import { useBitsStore } from '../store';

export interface NumberMethods {
  selectFocus: () => void;
}

interface NumberProps {
  ref: React.Ref<NumberMethods>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isMain?: boolean;
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
  focused: boolean;
  intValue: bigint;
}

function NumberComponent({
  ref,
  bits,
  index,
  blocksCount,
  inputRef,
  focused,
  intValue,
}: NumberProps) {
  const [value, setValue] = useState(intValue.toString());
  const [isEditing, setIsEditing] = useState(false);
  const updateWord = useBitsStore(state => state.updateWord);

  useImperativeHandle(ref, () => ({
    selectFocus: () => {
      if (inputRef?.current) {
        setTimeout(() => {
          inputRef.current?.select();
          inputRef.current?.focus();
        }, 0);
      }
    },
  }));

  useEffect(() => {
    setValue(intValue.toString());
  }, [intValue]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setIsEditing(false);
      updateWord(index, bits, value);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsEditing(true);
    setValue(e.target.value);
  };

  const handleBlur = () => {
    if (isEditing) {
      setIsEditing(false);
      setValue(intValue.toString());
    }
  };

  return (
    <div className={styles.container}>
      <input
        ref={inputRef}
        className={cc([
          styles.input,
          {
            [styles.inputFocused]: focused,
            [styles.inputAltered]: isEditing,
          },
        ])}
        type="text"
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      />
    </div>
  );
}

export const Number = memo(NumberComponent);
