import { memo, useEffect, useImperativeHandle, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { useBitsStore } from '@/words/stores/bits-store';
import stylesMain from './number-input-main.module.scss';
import stylesBase from './number-input-base.module.scss';

type NumberUseCase = 'main' | 'converter';

const styleCases = {
  main: stylesMain,
  converter: stylesBase,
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
  block?: string | number;
  focused: boolean;
  intValue: bigint;
  signed?: boolean;
  useCase: NumberUseCase;
  locked?: boolean;
}

function NumberInputComponent({
  ref,
  type,
  bits,
  base,
  index,
  block = 0,
  inputRef,
  focused,
  intValue,
  signed,
  useCase,
  locked = false,
}: NumberInputProps) {
  const styles = styleCases[useCase];
  const floatMode: FloatStandard = bits === 8 ? 'E4M3' : 'IEEE754';
  const [value, setValue] = useState(
    type === 'float'
      ? printToFloat(intValue, bits, floatMode)
      : printToBase({ value: intValue, base, signed, bits })
  );
  const [isEditing, setIsEditing] = useState(false);
  const updateWord = useBitsStore(state => state.updateWord);
  const sheetId = useBitsStore(state => state.sheetId);
  const id = `${sheetId}-${type}-${index}-b${block}-${bits}-${base}`;
  const isConverter = useCase === 'converter';
  const isEditable = focused && !locked;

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
    const value =
      type === 'float'
        ? printToFloat(intValue, bits, floatMode)
        : printToBase({ value: intValue, base, signed, bits });
    setValue(value);
  }, [base, bits, floatMode, intValue, signed, type]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Allow navigation keys always
    if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'Tab' ||
      e.key === 'Home' ||
      e.key === 'End'
    ) {
      return;
    }

    // Prevent all other keys when not editable
    if (!isEditable) {
      e.preventDefault();
      return;
    }

    switch (e.key) {
      case 'Enter':
        e.preventDefault();

        if (type === 'integer') {
          const validation = validateMultibaseNumber(value, {
            base,
            bits,
            signed: signed ? 'signed' : 'unsigned',
          });

          if (!validation.isValid || validation.value === undefined) {
            enqueueSnackbar(validation.error, {
              variant: 'warning',
            });

            return;
          }

          updateWord(index, bits, validation.value);
        } else if (type === 'float') {
          const validation = validateFloatNumber(value, { bits, standard: floatMode });

          if (!validation.isValid) {
            enqueueSnackbar(validation.error, {
              variant: 'warning',
            });

            return;
          }

          setValue(validation.value);
          updateWord(index, bits, validation.encoded);
        }

        setIsEditing(false);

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
    if (!isEditable) {
      return;
    }
    setIsEditing(true);
    setValue(e.target.value);
  };

  const handleBlur = () => {
    if (!isEditable || !isEditing) {
      return;
    }
    setIsEditing(false);
    setValue(printToBase({ value: intValue, base, signed, bits }));
  };

  return (
    <div className={cc([styles.container, { [styles.containerFocused]: focused }])}>
      <label className={styles.label} htmlFor={`number-${id}`}>
        {isConverter && type === 'integer' && <span>{base}:</span>}
        {isConverter && type === 'float' && <span>F:</span>}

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
          readOnly={!isEditable}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
      </label>
    </div>
  );
}

export const NumberInput = memo(NumberInputComponent);
