import { memo, useEffect, useImperativeHandle, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@domain/types';
import { validateMultibaseNumber } from '@utils/number/validate';
import { printToBase } from '@utils/number/convert';
import { useBitsStore } from '@/bits/stores/bits-store';
import stylesMain from './number-input-main.module.scss';
import stylesBase from './number-input-base.module.scss';

type NumberUseCase = 'main' | 'base';

const styleCases = {
  main: stylesMain,
  base: stylesBase,
};

export interface NumberMethods {
  selectFocus: () => void;
}

interface NumberInputProps {
  ref?: React.Ref<NumberMethods>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  type: BlockType;
  bits: BitIntResolution;
  base: number;
  index: number;
  blocksCount: number;
  focused: boolean;
  intValue: bigint;
  signed?: boolean;
  useCase: NumberUseCase;
}

function NumberInputComponent({
  ref,
  type,
  bits,
  base,
  index,
  inputRef,
  focused,
  intValue,
  signed,
  useCase,
}: NumberInputProps) {
  const styles = styleCases[useCase];
  const [value, setValue] = useState(printToBase({ value: intValue, base, signed, bits }));
  const [isEditing, setIsEditing] = useState(false);
  const updateWord = useBitsStore(state => state.updateWord);
  const sheetId = useBitsStore(state => state.sheetId);
  const id = `${sheetId}-${type}-${index}-${bits}-${base}`;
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
    setValue(printToBase({ value: intValue, base, signed, bits }));
  }, [base, bits, intValue, signed]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Enter':
        e.preventDefault();

        // eslint-disable-next-line no-case-declarations
        const {
          isValid,
          error,
          value: numberValue,
        } = validateMultibaseNumber(value, {
          base,
          bits,
          signed: signed ? 'signed' : 'unsigned',
        });

        if (!isValid || numberValue === undefined) {
          enqueueSnackbar(error, {
            variant: 'warning',
          });

          return;
        }

        setIsEditing(false);
        updateWord(index, bits, numberValue);
        break;
      case 'Escape':
        if (isEditing) {
          setIsEditing(false);
          setValue(printToBase({ value: intValue, base, signed, bits }));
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
      setValue(printToBase({ value: intValue, base, signed, bits }));
    }
  };

  return (
    <div className={cc([styles.container, { [styles.containerFocused]: focused }])}>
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

export const NumberInput = memo(NumberInputComponent);
