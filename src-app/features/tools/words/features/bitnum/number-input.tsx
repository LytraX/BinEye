import { memo, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import i18n from 'i18next';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { validateMultibaseNumber } from '@shared/utils/integer/validate';
import { validateFloatText } from '@shared/utils/float/validate';
import { printToBase } from '@shared/utils/integer/convert';
import { FloatFormat } from '@shared/utils/float/formats';
import { decodeFloat } from '@shared/utils/float/decode';
import { exactText, floatTextOf } from '@shared/utils/float/text';
import { ColorRGBAByteIndexBE } from '@shared/domain/colors';
import { isHistoryKey } from '@features/history/history-controls';
import { documentUndo } from '@/words/features/history-controls';
import { useDocumentStore } from '@/words/stores/document-store';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { exactHoverText, floatClassTag } from '@ui/controls/compact-number/shared/float-text';
import stylesMain from './number-input-main.module.scss';
import stylesBase from './number-input-base.module.scss';
import { useUncommitted } from '@ui/controls/uncommitted';

type NumberUseCase = 'main' | 'converter';

const styleCases = {
  main: stylesMain,
  converter: stylesBase,
};

/** The exact value a rounding snackbar shows is cut after this many digits */
const ROUNDED_SNACK_DIGITS = 60;

/**
 * The text an input of `type` shows for `intValue`: a float line's text (`floatShown`),
 * else `base` digits
 */
function displayText(
  type: BlockType,
  intValue: bigint,
  bits: BitIntResolution,
  base: number,
  signed: boolean | undefined,
  floatShown: string | undefined
): string {
  if (type === 'float') {
    return floatShown ?? '';
  }

  return printToBase({ value: intValue, base, signed, bits });
}

/** A float line's value: decoded, its text, whether that's exact, and its class tag */
function floatLineValue(intValue: bigint, format: FloatFormat) {
  const decoded = decodeFloat(intValue, format);
  const text = floatTextOf(decoded);
  return { decoded, shown: text.text, exact: text.exact, tag: floatClassTag(decoded) };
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
  /** A float line's format, and its label (`F`, `BF16`, `E5M2`) */
  floatFormat?: FloatFormat;
  floatLabel?: string;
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
  floatFormat,
  floatLabel,
}: NumberInputProps) {
  const styles = styleCases[useCase];
  // A float line's value (its text is made once per value: a 256-bit one can take milliseconds)
  const float = useMemo(
    () => (type === 'float' && floatFormat ? floatLineValue(intValue, floatFormat) : null),
    [type, floatFormat, intValue]
  );
  const floatShown = float?.shown;
  const [value, setValue] = useState(() =>
    displayText(type, intValue, bits, base, signed, floatShown)
  );
  const [isEditing, setIsEditing] = useState(false);
  useUncommitted(isEditing);
  // The BF16 and E5M2 lines' ids name their format (the FLOAT line's id doesn't)
  const formatSuffix = floatLabel && floatLabel !== 'F' ? `-${floatLabel}` : '';
  const id = `${sheetId}-${type}-${index}-b${block}-${bits}-${base}${formatSuffix}`;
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
    setValue(displayText(type, intValue, bits, base, signed, floatShown));
  }, [base, bits, intValue, signed, type, floatShown]);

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
      if (!isHistoryKey(e)) e.preventDefault();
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
        } else if (type === 'float' && floatFormat) {
          const validation = validateFloatText(value, floatFormat);

          if (!validation.isValid) {
            enqueueSnackbar(validation.error, {
              variant: 'warning',
            });

            return;
          }

          // Rounded to the nearest float: say which one was stored
          if (!validation.exact) {
            const stored = exactText(validation.encoded, floatFormat, ROUNDED_SNACK_DIGITS);
            enqueueSnackbar(
              i18n.t('tools.words.float.rounded', {
                format: floatFormat.label,
                value: stored.text,
              }),
              { variant: 'info' }
            );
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
          setValue(displayText(type, intValue, bits, base, signed, floatShown));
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
    // Not `isEditable`: a press on another word moves the sheet's focus before this blur
    if (!isEditing) return;
    setIsEditing(false);
    setValue(displayText(type, intValue, bits, base, signed, floatShown));
  };

  // While the text is edited, the marks of the stored value aren't shown
  const showApprox = float !== null && !float.exact && !isEditing;
  // A change made elsewhere on the sheet replaces the text being typed
  const stored = () => displayText(type, intValue, bits, base, signed, floatShown);
  const classTag = float !== null && !isEditing ? float.tag : '';

  // The exact value of a float shown rounded is the line's hover

  return (
    <div className={cc([styles.container, { [styles.containerFocused]: focused }])}>
      <label
        className={cc([styles.label, type === 'float' && styles.hintAnchor])}
        htmlFor={`number-${id}`}
      >
        {isConverter && type === 'integer' && <span>{base}:</span>}
        {isConverter && type === 'float' && (
          <span>
            {floatLabel ?? 'F'}:{showApprox && <span className={styles.approx}>≈</span>}
          </span>
        )}

        <input
          ref={inputRef}
          id={`number-${id}`}
          className={cc([
            styles.input,
            // An integer word's main input keeps in view in a row of blocks wider than the window
            !isConverter && type === 'integer' && styles.keepInView,
            type === 'float' && styles.floatInput,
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
          {...documentUndo(isEditing && value !== stored())}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
        {classTag && (
          <span className={styles.floatClass} title={classTag}>
            {classTag}
          </span>
        )}
        {float && (
          <HoverHint
            hint={() => exactHoverText(float.decoded)}
            disabled={!showApprox}
            placement="top-start"
          />
        )}
      </label>
    </div>
  );
}

export const NumberInput = memo(NumberInputComponent);
