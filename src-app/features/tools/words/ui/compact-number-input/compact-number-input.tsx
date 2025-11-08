import { memo, useState, useEffect, useRef, useMemo } from 'react';
import cc from 'classcat';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import styles from './compact-number-input.module.scss';

/** Get number of bits required to represent the value */
function getBitLength(value: bigint): number {
  if (value === 0n) return 1;
  let bits = 0;
  let v = value < 0n ? -value : value;
  while (v > 0n) {
    v >>= 1n;
    bits++;
  }
  return bits;
}

/** Pick smallest supported resolution that can hold bitLength bits */
function pickResolution(bits: number): BitIntResolution {
  if (bits <= 8) return 8;
  if (bits <= 16) return 16;
  if (bits <= 32) return 32;
  if (bits <= 64) return 64;
  if (bits <= 128) return 128;
  if (bits <= 256) return 256;
  if (bits <= 512) return 512;
  return 1024;
}

/** Get required bits for signed integer representation */
function getRequiredBitsForSigned(value: bigint): number {
  if (value === 0n) return 1;

  if (value > 0n) {
    // Positive: need bitLength + 1 for sign bit
    return getBitLength(value) + 1;
  } else {
    // Negative: check if it's exactly -2^n (like -128, -32768, etc.)
    const absValue = -value;
    const bitLength = getBitLength(absValue);

    // Check if absValue is a power of 2
    if ((absValue & (absValue - 1n)) === 0n) {
      // It's -2^n, fits in bitLength bits (e.g., -128 fits in 8 bits)
      return bitLength;
    } else {
      // Needs extra sign bit
      return bitLength + 1;
    }
  }
}

/** Auto-detect resolution for float values - 32 for smaller values, 64 for larger */
function pickFloatResolution(value: bigint): BitIntResolution {
  // For floats, check if the value fits in 32 bits
  const maxFloat32 = 0xffffffffn;
  if (value <= maxFloat32) return 32;
  return 64;
}

/** Base width for 8-bit (1 byte) representation */
const BYTE_WIDTH = 90;

/** Calculate width in pixels based on bit resolution */
function getWidthFromBits(bits: BitIntResolution): number {
  // if (bits === 8) return BYTE_WIDTH;
  if (bits <= 16) return BYTE_WIDTH * 2;
  return BYTE_WIDTH * 4; // 32bit and above
}

export interface CompactNumberInputProps {
  type: BlockType;
  bits?: BitIntResolution;
  base: number;
  intValue: bigint;
  signed?: boolean;
  locked?: boolean;
  onChange?: (value: bigint) => void;
  onWidthWillChange?: (widthDelta: number) => void;
}

function CompactNumberInputComponent({
  type,
  bits: propBits,
  base,
  intValue,
  signed,
  locked = false,
  onChange,
  onWidthWillChange,
}: CompactNumberInputProps) {
  // Internal bits state - can auto-adapt if propBits is not provided
  const initialBits = useMemo<BitIntResolution>(() => {
    if (propBits != null) return propBits;

    if (type === 'float') {
      return pickFloatResolution(intValue);
    } else {
      const requiredBitLength = signed
        ? getRequiredBitsForSigned(intValue)
        : getBitLength(intValue);
      return pickResolution(requiredBitLength);
    }
  }, [propBits, type, intValue, signed]);

  const [internalBits, setInternalBits] = useState<BitIntResolution>(initialBits);
  // Committed bits - only updates on Enter/blur, controls width
  const [committedBits, setCommittedBits] = useState<BitIntResolution>(initialBits);

  // Use propBits if provided, otherwise use internal state for validation
  const bits = propBits ?? internalBits;

  // Use propBits if provided, otherwise use committed bits for width
  const displayBits = propBits ?? committedBits;

  const floatMode: FloatStandard = bits === 8 ? 'E4M3' : 'IEEE754';
  const [value, setValue] = useState(
    type === 'float'
      ? printToFloat(intValue, bits, floatMode)
      : printToBase({ value: intValue, base, signed, bits })
  );
  const [isEditing, setIsEditing] = useState(false);
  const [isValid, setIsValid] = useState(true);
  const [lastValidValue, setLastValidValue] = useState(value);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Store callbacks in refs to avoid triggering effects when they change
  const onChangeRef = useRef(onChange);
  const onWidthWillChangeRef = useRef(onWidthWillChange);
  useEffect(() => {
    onChangeRef.current = onChange;
    onWidthWillChangeRef.current = onWidthWillChange;
  }, [onChange, onWidthWillChange]);

  // Update value and auto-adapt resolution when props change
  useEffect(() => {
    // DO NOT update value while user is editing - let them type freely!
    if (isEditing) return;

    // Auto-adapt internal resolution if not in fixed mode - EXPAND AND COLLAPSE
    if (propBits == null) {
      if (type === 'float') {
        const requiredResolution = pickFloatResolution(intValue);
        if (requiredResolution !== internalBits) {
          setInternalBits(requiredResolution);
        }
        if (requiredResolution !== committedBits) {
          // Calculate width delta and notify parent BEFORE committing
          const oldWidth = getWidthFromBits(committedBits);
          const newWidth = getWidthFromBits(requiredResolution);
          const widthDelta = newWidth - oldWidth;

          if (widthDelta !== 0) {
            onWidthWillChangeRef.current?.(widthDelta);
          }

          setCommittedBits(requiredResolution);
        }
      } else {
        const requiredBitLength = signed
          ? getRequiredBitsForSigned(intValue)
          : getBitLength(intValue);
        const requiredResolution = pickResolution(requiredBitLength);
        if (requiredResolution !== internalBits) {
          setInternalBits(requiredResolution);
        }
        if (requiredResolution !== committedBits) {
          // Calculate width delta and notify parent BEFORE committing
          const oldWidth = getWidthFromBits(committedBits);
          const newWidth = getWidthFromBits(requiredResolution);
          const widthDelta = newWidth - oldWidth;

          if (widthDelta !== 0) {
            onWidthWillChangeRef.current?.(widthDelta);
          }

          setCommittedBits(requiredResolution);
        }
      }
    }

    const newValue =
      type === 'float'
        ? printToFloat(intValue, bits, floatMode)
        : printToBase({ value: intValue, base, signed, bits });
    setValue(newValue);
    setLastValidValue(newValue);
    setIsValid(true);
  }, [
    base,
    bits,
    floatMode,
    intValue,
    signed,
    type,
    propBits,
    internalBits,
    committedBits,
    isEditing,
  ]);

  // Calculate width based on committed bits (memoized to prevent flickering)
  const width = useMemo(() => getWidthFromBits(displayBits), [displayBits]);

  // Calculate optimal font size based on available width
  const getFontSize = (str: string, containerWidth: number): number => {
    if (str.length === 0) return 1.7; // Max size for empty string

    // Constants
    const padding = 16; // 8px on each side
    const charWidthRatio = 0.6; // Monospace character width is ~60% of font size
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);

    // Available width for text
    const availableWidth = containerWidth - padding;

    // Calculate optimal font size in rem
    // availableWidth = str.length * fontSize(rem) * rootFontSize * charWidthRatio
    // fontSize(rem) = availableWidth / (str.length * rootFontSize * charWidthRatio)
    const optimalFontSize = availableWidth / (str.length * rootFontSize * charWidthRatio);

    // Clamp between 0.9rem and 1.7rem
    return Math.max(0.9, Math.min(1.7, optimalFontSize));
  };

  const fontSize = getFontSize(value, width);
  const getSignLabel = () => {
    if (signed) {
      return 'Signed';
    } else {
      return 'Unsigned';
    }
  };

  const handleViewClick = () => {
    if (locked) return;
    setIsEditing(true);
    // Select all and focus after state update
    setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.select();
        inputRef.current.focus();
      }
    }, 0);
  };

  const adjustTextareaHeight = () => {
    if (inputRef.current) {
      const actualHeight = Math.ceil(inputRef.current.getBoundingClientRect().height);
      inputRef.current.style.minHeight = `${actualHeight}px`;
    }
  };

  // Auto-resize textarea when editing and value changes
  useEffect(() => {
    if (isEditing) {
      adjustTextareaHeight();
    }
  }, [value, isEditing]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    setValue(newValue);

    // Validate on change to update error state
    if (type === 'integer') {
      // In auto-adapt mode, validate with max resolution to allow any valid number
      const validationBits = propBits == null ? 1024 : bits;
      const validation = validateMultibaseNumber(newValue, {
        base,
        bits: validationBits,
        signed: signed ? 'signed' : 'unsigned',
      });

      if (validation.value !== undefined) {
        // If auto-adapt mode, calculate required resolution and adapt
        if (propBits == null) {
          const requiredBitLength = signed
            ? getRequiredBitsForSigned(validation.value)
            : getBitLength(validation.value);
          const requiredResolution = pickResolution(requiredBitLength);

          // ADAPT resolution - both expand AND collapse
          if (requiredResolution !== internalBits) {
            setInternalBits(requiredResolution);
          }
        }
        setIsValid(true);
      } else {
        setIsValid(validation.isValid);
      }
    } else if (type === 'float') {
      // In auto-adapt mode, validate with max resolution
      const validationBits = propBits == null ? 64 : bits;
      const validationMode: FloatStandard = validationBits === 8 ? 'E4M3' : 'IEEE754';
      const validation = validateFloatNumber(newValue, {
        bits: validationBits,
        standard: validationMode,
      });

      if (validation.isValid && validation.encoded !== undefined) {
        // If auto-adapt mode, calculate required resolution and adapt
        if (propBits == null) {
          const requiredResolution = pickFloatResolution(validation.encoded);

          // ADAPT resolution - both expand AND collapse
          if (requiredResolution !== internalBits) {
            setInternalBits(requiredResolution);
          }
        }
        setIsValid(true);
      } else {
        setIsValid(validation.isValid);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCommit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsEditing(false);
      setValue(lastValidValue);
      setIsValid(true);
    }
  };

  const handleCommit = () => {
    if (type === 'integer') {
      // In auto-adapt mode, validate with max resolution to allow any valid number
      const validationBits = propBits == null ? 1024 : bits;
      const validation = validateMultibaseNumber(value, {
        base,
        bits: validationBits,
        signed: signed ? 'signed' : 'unsigned',
      });

      if (validation.value !== undefined) {
        // If auto-adapt mode, calculate required resolution and adapt
        if (propBits == null) {
          const requiredBitLength = signed
            ? getRequiredBitsForSigned(validation.value)
            : getBitLength(validation.value);
          const requiredResolution = pickResolution(requiredBitLength);

          // ADAPT resolution - both expand AND collapse
          if (requiredResolution !== internalBits) {
            setInternalBits(requiredResolution);
          }
          // Update committed bits to change width - ONLY if it actually changes
          if (requiredResolution !== committedBits) {
            // Calculate width delta and notify parent BEFORE committing
            const oldWidth = getWidthFromBits(committedBits);
            const newWidth = getWidthFromBits(requiredResolution);
            const widthDelta = newWidth - oldWidth;

            if (widthDelta !== 0) {
              onWidthWillChange?.(widthDelta);
            }

            setCommittedBits(requiredResolution);
          }
        }

        setLastValidValue(value);
        setIsValid(true);
        setIsEditing(false);
        onChangeRef.current?.(validation.value);
        return;
      }

      // Invalid input
      setIsValid(false);
    } else if (type === 'float') {
      // In auto-adapt mode, validate with max resolution
      const validationBits = propBits == null ? 64 : bits;
      const validationMode: FloatStandard = validationBits === 8 ? 'E4M3' : 'IEEE754';
      const validation = validateFloatNumber(value, {
        bits: validationBits,
        standard: validationMode,
      });

      if (validation.isValid && validation.encoded !== undefined) {
        // If auto-adapt mode, calculate required resolution and adapt
        if (propBits == null) {
          const requiredResolution = pickFloatResolution(validation.encoded);

          // ADAPT resolution - both expand AND collapse
          if (requiredResolution !== internalBits) {
            setInternalBits(requiredResolution);
          }
          // Update committed bits to change width - ONLY if it actually changes
          if (requiredResolution !== committedBits) {
            // Calculate width delta and notify parent BEFORE committing
            const oldWidth = getWidthFromBits(committedBits);
            const newWidth = getWidthFromBits(requiredResolution);
            const widthDelta = newWidth - oldWidth;

            if (widthDelta !== 0) {
              onWidthWillChange?.(widthDelta);
            }

            setCommittedBits(requiredResolution);
          }
        }

        const displayValue = validation.value;
        setValue(displayValue);
        setLastValidValue(displayValue);
        setIsValid(true);
        setIsEditing(false);
        onChangeRef.current?.(validation.encoded);
        return;
      }

      // Invalid input
      setIsValid(false);
    }
  };

  const handleBlur = () => {
    if (!isValid) {
      // Fallback to last valid value on blur if invalid
      setValue(lastValidValue);
      setIsValid(true);
    } else {
      handleCommit();
    }
    setIsEditing(false);
  };

  return (
    <div
      className={styles.container}
      style={{
        width: `${width}px`,
        maxWidth: `${width}px`,
        minWidth: `${width}px`,
      }}
    >
      {isEditing ? (
        <textarea
          ref={inputRef}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={cc([styles.input, { [styles.inputError]: !isValid }])}
          style={{ fontSize: `${fontSize}rem` }}
          rows={1}
        />
      ) : (
        <div
          onClick={handleViewClick}
          className={cc([styles.view, { [styles.viewLocked]: locked }])}
          style={{ fontSize: `${fontSize}rem` }}
        >
          {value}
        </div>
      )}
      <div className={styles.info} style={{ opacity: isEditing ? 0.6 : 0.8 }}>
        <div>
          <span>{bits} BIT</span>
          {type !== 'float' && <span>{getSignLabel()}</span>}
        </div>
      </div>
    </div>
  );
}

export const CompactNumberInput = memo(CompactNumberInputComponent);
