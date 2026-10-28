import { memo, useEffect, useImperativeHandle, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { ColorRGBAByteIndexBE } from '@shared/domain/colors';
import { useDocumentStore } from '@/words/stores/document-store';
import stylesMain from './number-input-main.module.scss';
import stylesBase from './number-input-base.module.scss';

type NumberUseCase = 'main' | 'converter';

const styleCases = {
  main: stylesMain,
  converter: stylesBase,
};

/** The float encoding of a word: E4M3 for 8 bits, IEEE 754 otherwise */
function floatStandard(bits: BitIntResolution): FloatStandard {
  return bits === 8 ? 'E4M3' : 'IEEE754';
}

/** The text an input of `type` shows for `intValue`: float text for `float`, else `base` digits */
function displayText(
  type: BlockType,
  intValue: bigint,
  bits: BitIntResolution,
  base: number,
  signed: boolean | undefined
): string {
  return type === 'float'
    ? printToFloat(intValue, bits, floatStandard(bits))
    : printToBase({ value: intValue, base, signed, bits });
}

export interface NumberMethods {
  selectFocus: () => void;
}

interface NumberInputProps {
  ref?: React.Ref<NumberMethods>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  sheetId: SheetId;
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
  sheetId,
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
  const floatMode = floatStandard(bits);
  const [value, setValue] = useState(() => displayText(type, intValue, bits, base, signed));
  const [isEditing, setIsEditing] = useState(false);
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
    setValue(displayText(type, intValue, bits, base, signed));
  }, [base, bits, intValue, signed, type]);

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

          useDocumentStore.getState().setNumberWord(sheetId, bits, index, validation.value);
        } else if (type === 'float') {
          const validation = validateFloatNumber(value, { bits, standard: floatMode });

          if (!validation.isValid) {
            enqueueSnackbar(validation.error, {
              variant: 'warning',
            });

            return;
          }

          setValue(validation.value);
          useDocumentStore.getState().setNumberWord(sheetId, bits, index, validation.encoded);
        } else if (type === 'color32') {
          // One byte of the colour: `block` is its part (R, G, B, A)
          const validation = validateMultibaseNumber(value, { base: 10, bits: 8 });

          if (!validation.isValid || validation.value === undefined) {
            enqueueSnackbar(validation.error, {
              variant: 'warning',
            });

            return;
          }

          const byte = Number(validation.value);
          setValue(String(byte));
          useDocumentStore
            .getState()
            .setNumberColorPart(sheetId, index, Number(block) as ColorRGBAByteIndexBE, byte);
        }

        setIsEditing(false);

        break;
      case 'Escape':
        if (isEditing) {
          setIsEditing(false);
          setValue(displayText(type, intValue, bits, base, signed));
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
    setValue(displayText(type, intValue, bits, base, signed));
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
            // An integer word's main input keeps in view in a row of blocks wider than the window
            !isConverter && type === 'integer' && styles.keepInView,
            {
              [styles.inputFocused]: focused,
              [styles.inputAltered]: isEditing,
            },
          ])}
          // The main input is as wide as its text (see number-input-main.module.scss)
          style={{ '--chars': value.length } as React.CSSProperties}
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
