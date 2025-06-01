import { memo, useEffect, useImperativeHandle, useState } from 'react';
import cc from 'classcat';
import { BitIntResolution } from '@data-access/bitint';
import { convertToBase } from '@utils/number/convert';
import { useBitsStore } from '../bits-store';
import stylesMain from './number-main.module.scss';
import stylesBase from './number-base.module.scss';

type NumberUseCase = 'main' | 'base';

const styleCases = {
  main: stylesMain,
  base: stylesBase,
};

export interface NumberMethods {
  selectFocus: () => void;
}

interface NumberProps {
  ref?: React.Ref<NumberMethods>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  bits: BitIntResolution;
  base: number;
  index: number;
  blocksCount: number;
  focused: boolean;
  intValue: bigint;
  useCase: NumberUseCase;
}

function NumberComponent({
  ref,
  bits,
  base,
  index,
  inputRef,
  focused,
  intValue,
  useCase,
}: NumberProps) {
  const styles = styleCases[useCase];
  const [value, setValue] = useState(convertToBase(intValue, base));
  const [isEditing, setIsEditing] = useState(false);
  const updateWord = useBitsStore(state => state.updateWord);
  const id = `${index}-${bits}-${base}`;
  const isBase = useCase === 'base';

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
    setValue(convertToBase(intValue, base));
  }, [base, intValue]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        setIsEditing(false);
        updateWord(index, bits, value);
        break;
      case 'Escape':
        if (isEditing) {
          setIsEditing(false);
          setValue(convertToBase(intValue, base));
        }
        break;
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIsEditing(true);
    setValue(e.target.value);
  };

  const handleBlur = () => {
    if (isEditing) {
      setIsEditing(false);
      setValue(convertToBase(intValue, base));
    }
  };

  return (
    <div
      className={cc([styles.container, { [styles.containerFocused]: focused }])}
    >
      <label className={styles.label} htmlFor={`number-${id}`}>
        {isBase && <span>{base}:</span>}

        <input
          ref={inputRef}
          id={`number-${id}`}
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
      </label>
    </div>
  );
}

export const Number = memo(NumberComponent);
