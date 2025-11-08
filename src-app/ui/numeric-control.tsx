import React, { useRef, useCallback, useState, useEffect, useId } from 'react';
import Box, { type BoxProps } from '@mui/joy/Box';
import Button from '@mui/joy/Button';
import FormControl from '@mui/joy/FormControl';
import FormLabel, { FormLabelProps } from '@mui/joy/FormLabel';
import FormHelperText from '@mui/joy/FormHelperText';
import Input, { type InputProps as JoyInputProps } from '@mui/joy/Input';
import { LuMinus as MinusIcon, LuPlus as PlusIcon } from 'react-icons/lu';
import { useLongPress } from './use-long-press';

export interface NumericControlProps extends Pick<JoyInputProps, 'ref' | 'size'> {
  inputControlRef?: React.Ref<HTMLDivElement | null>;
  value?: number;
  defaultValue?: number;
  onChange: (value: number) => void;
  label?: string;
  readOnly?: boolean;
  shiftValue?: number;
  longPressShiftValue?: number;
  textfieldProps?: JoyInputProps;
  labelProps?: FormLabelProps;
  disabled?: boolean;
  InputProps?: React.InputHTMLAttributes<HTMLInputElement>;
  containerProps?: BoxProps;
  showErrorText?: boolean;
  isInvalid?: boolean;
  errorText?: string;
  minimumValue?: number;
  maximumValue?: number;
}

const numberFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

const parseNumber = (value: string) => {
  const parts = numberFormat.formatToParts(12345.6);
  const groupSeparator = parts.find(part => part.type === 'group')?.value || '';
  const decimalSeparator = parts.find(part => part.type === 'decimal')?.value || '.';
  const cleanedValue = value
    .replace(new RegExp(`\\${groupSeparator}`, 'g'), '')
    .replace(decimalSeparator, '.');
  return parseFloat(cleanedValue);
};

export function NumericControl({
  ref,
  inputControlRef,
  value,
  defaultValue,
  onChange,
  label,
  readOnly = true,
  shiftValue = 1,
  longPressShiftValue,
  textfieldProps,
  labelProps,
  disabled = false,
  InputProps,
  containerProps,
  showErrorText = false,
  isInvalid = false,
  errorText,
  minimumValue,
  maximumValue,
}: NumericControlProps) {
  const [internalValue, setInternalValue] = useState<string>(
    (value ?? defaultValue ?? 0).toString()
  );

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value !== undefined) {
      setInternalValue(numberFormat.format(value));
    }
  }, [value]);

  const minusLongPressTimerRef = useRef<NodeJS.Timeout>(null);
  const plusLongPressTimerRef = useRef<NodeJS.Timeout>(null);

  const handleMinusLongPressStart = useCallback(() => {
    let currentFieldValue = parseNumber(internalValue);
    minusLongPressTimerRef.current = setInterval(() => {
      currentFieldValue -= longPressShiftValue ?? shiftValue;
      if (minimumValue !== undefined && currentFieldValue < minimumValue) {
        currentFieldValue = minimumValue;

        if (minusLongPressTimerRef.current) {
          clearInterval(minusLongPressTimerRef.current);
        }
      }
      setInternalValue(numberFormat.format(currentFieldValue));
      onChange(currentFieldValue);
    }, 100);
  }, [internalValue, longPressShiftValue, shiftValue, onChange, minimumValue]);

  const handleMinusLongPressEnd = useCallback(() => {
    if (minusLongPressTimerRef.current) {
      clearInterval(minusLongPressTimerRef.current);
    }
  }, []);

  const handleMinusClick = useCallback(() => {
    let newValue = parseNumber(internalValue) - shiftValue;
    if (minimumValue !== undefined && newValue < minimumValue) {
      newValue = minimumValue;
    }
    setInternalValue(numberFormat.format(newValue));
    if (newValue !== parseNumber(internalValue)) {
      onChange(newValue);
    }
  }, [internalValue, shiftValue, onChange, minimumValue]);

  const handlePlusLongPressStart = useCallback(() => {
    let currentFieldValue = parseNumber(internalValue);
    plusLongPressTimerRef.current = setInterval(() => {
      currentFieldValue += longPressShiftValue ?? shiftValue;
      if (maximumValue !== undefined && currentFieldValue > maximumValue) {
        currentFieldValue = maximumValue;
        if (plusLongPressTimerRef.current) {
          clearInterval(plusLongPressTimerRef.current);
        }
      }
      setInternalValue(numberFormat.format(currentFieldValue));
      onChange(currentFieldValue);
    }, 100);
  }, [internalValue, longPressShiftValue, shiftValue, onChange, maximumValue]);

  const handlePlusLongPressEnd = useCallback(() => {
    if (plusLongPressTimerRef.current) {
      clearInterval(plusLongPressTimerRef.current);
    }
  }, []);

  const handlePlusClick = useCallback(() => {
    let newValue = parseNumber(internalValue) + shiftValue;
    if (maximumValue !== undefined && newValue > maximumValue) {
      newValue = maximumValue;
    }
    setInternalValue(numberFormat.format(newValue));
    if (newValue !== parseNumber(internalValue)) {
      onChange(newValue);
    }
  }, [internalValue, shiftValue, onChange, maximumValue]);

  const handleInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = event.target.value;
      setInternalValue(newValue);
      let numericValue = parseNumber(newValue);
      if (!isNaN(numericValue)) {
        if (minimumValue !== undefined && numericValue < minimumValue) {
          numericValue = minimumValue;
        }
        if (maximumValue !== undefined && numericValue > maximumValue) {
          numericValue = maximumValue;
        }
        if (numericValue !== parseNumber(internalValue)) {
          onChange(numericValue);
        }
      }
    },
    [onChange, minimumValue, maximumValue, internalValue]
  );

  const handleWheel = useCallback(
    (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.deltaY < 0) {
        handlePlusClick();
      } else {
        handleMinusClick();
      }
    },
    [handlePlusClick, handleMinusClick]
  );

  useEffect(() => {
    const inputElement = inputRef.current;
    if (inputElement) {
      inputElement.addEventListener('wheel', handleWheel, { passive: false });
    }
    return () => {
      if (inputElement) {
        inputElement.removeEventListener('wheel', handleWheel);
      }
    };
  }, [handleWheel]);

  const minusLongPressEvents = useLongPress({
    onLongPressStart: handleMinusLongPressStart,
    onLongPressEnd: handleMinusLongPressEnd,
    onClick: handleMinusClick,
  });

  const plusLongPressEvents = useLongPress({
    onLongPressStart: handlePlusLongPressStart,
    onLongPressEnd: handlePlusLongPressEnd,
    onClick: handlePlusClick,
  });

  const generatedId = useId();
  const inputId = textfieldProps?.id ?? InputProps?.id ?? generatedId;

  const { slotProps: userSlotProps, sx: userSx, ...restInputProps } = textfieldProps ?? {};

  const startDecorator = (
    <Button
      variant="soft"
      color={isInvalid ? 'danger' : 'neutral'}
      size="sm"
      disabled={disabled}
      sx={{ mr: 1 }}
      {...minusLongPressEvents}
    >
      <MinusIcon fontSize="inherit" />
    </Button>
  );

  const endDecorator = (
    <Button
      variant="soft"
      color={isInvalid ? 'danger' : 'neutral'}
      size="sm"
      disabled={disabled}
      sx={{ ml: 1 }}
      {...plusLongPressEvents}
    >
      <PlusIcon fontSize="inherit" />
    </Button>
  );

  const baseInputSx = {
    '& input': { textAlign: 'center' },
    '& input[type=number]': {
      MozAppearance: 'textfield',
      WebkitAppearance: 'none',
      appearance: 'none',
      margin: 0,
    },
    '& input[type=number]::-webkit-inner-spin-button': {
      WebkitAppearance: 'none',
      margin: 0,
    },
    '& input[type=number]::-webkit-outer-spin-button': {
      WebkitAppearance: 'none',
      margin: 0,
    },
  };

  const mergedSx =
    userSx !== undefined
      ? Array.isArray(userSx)
        ? [baseInputSx, ...userSx]
        : [baseInputSx, userSx]
      : baseInputSx;

  const userInputSlot = userSlotProps?.input;

  let mergedSlotProps: JoyInputProps['slotProps'] | undefined;

  type InputSlotProps =
    NonNullable<JoyInputProps['slotProps']> extends { input?: infer T }
      ? T
      : Record<string, unknown>;

  const baseInputSlot: InputSlotProps = {
    ...(InputProps ?? {}),
    readOnly,
    'aria-label': label,
    ref: inputRef,
  };

  if (userSlotProps) {
    let mergedInputSlot;
    if (typeof userInputSlot === 'function') {
      mergedInputSlot = (ownerState: Parameters<typeof userInputSlot>[0]) => ({
        ...baseInputSlot,
        ...userInputSlot(ownerState),
      });
    } else {
      mergedInputSlot = {
        ...baseInputSlot,
        ...(userInputSlot ?? {}),
      };
    }
    mergedSlotProps = { ...userSlotProps, input: mergedInputSlot };
  } else {
    mergedSlotProps = { input: baseInputSlot };
  }

  return (
    <Box
      {...containerProps}
      ref={ref}
      sx={{ display: 'flex', alignItems: 'center', ...containerProps?.sx }}
    >
      <FormControl
        error={isInvalid}
        disabled={disabled}
        size="sm"
        sx={{ width: '100%', flexGrow: 1 }}
      >
        {label && (
          <FormLabel {...labelProps} htmlFor={inputId}>
            {label}
          </FormLabel>
        )}
        <Input
          ref={inputControlRef}
          id={inputId}
          value={internalValue}
          onChange={handleInputChange}
          readOnly={readOnly}
          disabled={disabled}
          startDecorator={startDecorator}
          endDecorator={endDecorator}
          slotProps={mergedSlotProps}
          sx={mergedSx}
          {...restInputProps}
        />
        {isInvalid && showErrorText && errorText && <FormHelperText>{errorText}</FormHelperText>}
      </FormControl>
    </Box>
  );
}
