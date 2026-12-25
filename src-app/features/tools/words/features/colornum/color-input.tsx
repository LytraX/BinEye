import { memo, useRef, useState } from 'react';
import { enqueueSnackbar } from 'notistack';
import cc from 'classcat';
import { validateCssColor } from '@utils/color/validate';
import { convertToRgb } from '@shared/utils/color/convert';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { documentUndo } from '@ui/controls/document-undo';
import { useDocumentStore } from '@/words/stores/document-store';
import styles from './color-input.module.scss';
import { useUncommitted } from '@ui/controls/uncommitted';

interface ColorInputProps {
  sheetId: SheetId;
  index: number;
  value: string;
  hasAlpha: boolean;
}

function ColorInputComponent({ sheetId, index, value: inValue, hasAlpha }: ColorInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(inValue);
  const [isEditing, setIsEditing] = useState(false);

  // The stored colour's own text isn't typed, whoever wrote it: it follows the next change
  if (isEditing && value === inValue) setIsEditing(false);

  const commit = () => {
    // Nothing typed: `value` can be an older colour's text
    if (!isEditing) return;
    const validation = validateCssColor(value);

    if (validation.isValid === false) {
      enqueueSnackbar(validation.error, {
        variant: 'warning',
      });

      return;
    }

    const { r, g, b } = convertToRgb(validation.type, validation.values);
    const a = validation.alpha !== null ? Math.round(validation.alpha * 255) : 1;

    setIsEditing(false);
    // A colour with alpha, in an alpha format, sets A too; otherwise A is kept
    useDocumentStore
      .getState()
      .setNumberColor(sheetId, index, { r, g, b, a }, validation.alpha !== null ? hasAlpha : false);
  };
  useUncommitted(isEditing, commit);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Enter':
        e.preventDefault();

        commit();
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
      {...documentUndo(isEditing)}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  );
}

export const ColorInput = memo(ColorInputComponent);
