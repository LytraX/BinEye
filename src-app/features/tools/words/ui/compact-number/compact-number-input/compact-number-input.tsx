import { memo, useState, useEffect, useRef, useMemo } from 'react';
import cc from 'classcat';
import { BitIntResolution, BlockType, SignMode } from '@shared/tools/words/domain/blocks';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { CompactBits } from './compact-bits';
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

/** Get max value for a given resolution and signedness */
function getMaxValue(resolution: BitIntResolution, signed: boolean): bigint {
  if (signed) {
    return (1n << BigInt(resolution - 1)) - 1n; // 2^(n-1) - 1
  } else {
    return (1n << BigInt(resolution)) - 1n; // 2^n - 1
  }
}

/** Get min value for a given resolution and signedness */
function getMinValue(resolution: BitIntResolution, signed: boolean): bigint {
  if (signed) {
    return -(1n << BigInt(resolution - 1)); // -2^(n-1)
  } else {
    return 0n;
  }
}

/**
 * Determine optimal sign and resolution for a value.
 * Returns { signed, resolution } based on the auto-adapt logic.
 */
function determineOptimalSignAndResolution(
  value: bigint,
  fixedSigned?: boolean,
  fixedResolution?: BitIntResolution
): { signed: boolean; resolution: BitIntResolution } {
  // If both are fixed, just return them
  if (fixedSigned !== undefined && fixedResolution !== undefined) {
    return { signed: fixedSigned, resolution: fixedResolution };
  }

  // If only resolution is fixed, determine sign
  if (fixedResolution !== undefined) {
    // If signed is not fixed, determine it
    if (fixedSigned === undefined) {
      // Negative always needs signed
      if (value < 0n) {
        return { signed: true, resolution: fixedResolution };
      }
      // Positive: use unsigned if possible
      const maxUnsigned = getMaxValue(fixedResolution, false);
      if (value <= maxUnsigned) {
        return { signed: false, resolution: fixedResolution };
      }
      // Doesn't fit unsigned, use signed
      return { signed: true, resolution: fixedResolution };
    }
    return { signed: fixedSigned, resolution: fixedResolution };
  }

  // If only signed is fixed, determine resolution
  if (fixedSigned !== undefined) {
    const requiredBits = fixedSigned ? getRequiredBitsForSigned(value) : getBitLength(value);
    return { signed: fixedSigned, resolution: pickResolution(requiredBits) };
  }

  // Both are auto-adapt
  // Start with signed by default, but switch to unsigned for positive numbers when beneficial
  if (value < 0n) {
    // Negative: must be signed
    const requiredBits = getRequiredBitsForSigned(value);
    return { signed: true, resolution: pickResolution(requiredBits) };
  }

  // Positive: try to find smallest representation
  // First try current signed at minimal resolution
  const requiredBitsSigned = getRequiredBitsForSigned(value);
  const resolutionForSigned = pickResolution(requiredBitsSigned);

  // Try unsigned
  const requiredBitsUnsigned = getBitLength(value);
  const resolutionForUnsigned = pickResolution(requiredBitsUnsigned);

  // If unsigned uses smaller or equal resolution, prefer unsigned
  if (resolutionForUnsigned <= resolutionForSigned) {
    return { signed: false, resolution: resolutionForUnsigned };
  }

  // Otherwise use signed
  return { signed: true, resolution: resolutionForSigned };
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
  onChange?: (value: bigint, metadata?: { signed: boolean; bits: BitIntResolution }) => void;
  onWidthWillChange?: (widthDelta: number) => void;
}

function CompactNumberInputComponent({
  type,
  bits: propBits,
  base,
  intValue,
  signed: propSigned,
  locked = false,
  onChange,
  onWidthWillChange,
}: CompactNumberInputProps) {
  // Calculate optimal state directly from intValue (no useState, always fresh)
  const optimalState = useMemo(() => {
    if (type === 'float') {
      return {
        bits: propBits ?? pickFloatResolution(intValue),
        signed: true,
      };
    } else {
      const optimal = determineOptimalSignAndResolution(intValue, propSigned, propBits);
      return {
        bits: propBits ?? optimal.resolution,
        signed: propSigned ?? optimal.signed,
      };
    }
  }, [propBits, propSigned, type, intValue]);

  // Internal state only for temporary changes during editing
  const [editingBits, setEditingBits] = useState<BitIntResolution | null>(null);
  const [editingSigned, setEditingSigned] = useState<boolean | null>(null);

  // Use editing state if available, otherwise use optimal
  const internalBits = editingBits ?? optimalState.bits;
  const internalSigned = editingSigned ?? optimalState.signed;

  // Committed bits - only updates on Enter/blur, controls width
  const [committedBits, setCommittedBits] = useState<BitIntResolution>(optimalState.bits);
  const [committedSigned, setCommittedSigned] = useState<boolean>(optimalState.signed);

  // Use propBits if provided, otherwise use internal state for validation
  const bits = propBits ?? internalBits;
  // Use propSigned if provided, otherwise use internal state
  const signed = propSigned ?? internalSigned;

  // Use propBits if provided, otherwise use committed bits for width
  const displayBits = propBits ?? committedBits;

  const floatMode: FloatStandard = bits === 8 ? 'E4M3' : 'IEEE754';

  // Mask intValue to committed bit resolution for display (stable, no flicker during editing)
  const maskedIntValue = useMemo(() => {
    const bitsToUse = propBits ?? committedBits;
    const mask = (1n << BigInt(bitsToUse)) - 1n;
    return intValue & mask;
  }, [intValue, committedBits, propBits]);

  const [value, setValue] = useState(() =>
    type === 'float'
      ? printToFloat(intValue, optimalState.bits, floatMode)
      : printToBase({
          value: intValue & ((1n << BigInt(optimalState.bits)) - 1n),
          base,
          signed: optimalState.signed,
          bits: optimalState.bits,
        })
  );
  const [isEditing, setIsEditing] = useState(false);
  const [isValid, setIsValid] = useState(true);
  const [lastValidValue, setLastValidValue] = useState(value);
  const [hoveredBit, setHoveredBit] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Store callbacks in refs to avoid triggering effects when they change
  const onChangeRef = useRef(onChange);
  const onWidthWillChangeRef = useRef(onWidthWillChange);
  useEffect(() => {
    onChangeRef.current = onChange;
    onWidthWillChangeRef.current = onWidthWillChange;
  }, [onChange, onWidthWillChange]);

  // Derive display value directly - no useState flicker!
  const displayValue = useMemo(() => {
    if (isEditing) return value; // Don't change while editing

    return type === 'float'
      ? printToFloat(intValue, optimalState.bits, floatMode)
      : printToBase({
          value: maskedIntValue,
          base,
          signed: optimalState.signed,
          bits: optimalState.bits,
        });
  }, [
    isEditing,
    value,
    type,
    intValue,
    optimalState.bits,
    optimalState.signed,
    floatMode,
    maskedIntValue,
    base,
  ]);

  // Sync value state only when not editing
  useEffect(() => {
    if (isEditing) return;
    setValue(displayValue);
    setLastValidValue(displayValue);
    setIsValid(true);
  }, [displayValue, isEditing]);

  // Update committed state when optimal changes
  useEffect(() => {
    if (isEditing) return;

    if (optimalState.bits !== committedBits && propBits == null) {
      const oldWidth = getWidthFromBits(committedBits);
      const newWidth = getWidthFromBits(optimalState.bits);
      const widthDelta = newWidth - oldWidth;

      if (widthDelta !== 0) {
        onWidthWillChangeRef.current?.(widthDelta);
      }

      setCommittedBits(optimalState.bits);
    }

    if (optimalState.signed !== committedSigned && propSigned == null) {
      setCommittedSigned(optimalState.signed);
    }
  }, [optimalState, committedBits, committedSigned, propBits, propSigned, isEditing]);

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

  const fontSize = getFontSize(isEditing ? value : displayValue, width);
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
      const actualHeight = Math.round(inputRef.current.getBoundingClientRect().height);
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
      // When auto-adapting sign, use signed for validation (more permissive)
      const validationSigned: SignMode =
        propSigned == null ? 'signed' : signed ? 'signed' : 'unsigned';
      const validation = validateMultibaseNumber(newValue, {
        base,
        bits: validationBits,
        signed: validationSigned,
      });

      if (validation.value !== undefined) {
        // If auto-adapt mode, calculate required resolution and sign
        if (propBits == null || propSigned == null) {
          const optimal = determineOptimalSignAndResolution(validation.value, propSigned, propBits);

          // ADAPT sign - use editing state during typing
          if (propSigned == null && optimal.signed !== internalSigned) {
            setEditingSigned(optimal.signed);
          }

          // ADAPT resolution - both expand AND collapse
          if (propBits == null && optimal.resolution !== internalBits) {
            setEditingBits(optimal.resolution);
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
            setEditingBits(requiredResolution);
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
      // When auto-adapting sign, use signed for validation (more permissive)
      const validationSigned: SignMode =
        propSigned == null ? 'signed' : signed ? 'signed' : 'unsigned';
      const validation = validateMultibaseNumber(value, {
        base,
        bits: validationBits,
        signed: validationSigned,
      });

      if (validation.value !== undefined) {
        let finalSigned = signed;
        let finalBits = bits;

        // If auto-adapt mode, calculate required resolution and sign
        if (propBits == null || propSigned == null) {
          const optimal = determineOptimalSignAndResolution(validation.value, propSigned, propBits);

          finalSigned = propSigned ?? optimal.signed;
          finalBits = propBits ?? optimal.resolution;

          // Update committed bits and sign to change width - ONLY if it actually changes
          if (
            (propBits == null && optimal.resolution !== committedBits) ||
            (propSigned == null && optimal.signed !== committedSigned)
          ) {
            // Calculate width delta and notify parent BEFORE committing
            const oldWidth = getWidthFromBits(committedBits);
            const newWidth = getWidthFromBits(optimal.resolution);
            const widthDelta = newWidth - oldWidth;

            if (widthDelta !== 0) {
              onWidthWillChange?.(widthDelta);
            }

            if (propBits == null) setCommittedBits(optimal.resolution);
            if (propSigned == null) setCommittedSigned(optimal.signed);
          }
        }

        // Clear editing state
        setEditingBits(null);
        setEditingSigned(null);

        // Update display value with final sign and bits
        const finalDisplayValue = printToBase({
          value: validation.value,
          base,
          signed: finalSigned,
          bits: finalBits,
        });

        // Convert to unsigned bit pattern for storage (BitInt stores unsigned values)
        const mask = (1n << BigInt(finalBits)) - 1n;
        const unsignedValue = validation.value & mask;

        setLastValidValue(finalDisplayValue);
        setValue(finalDisplayValue);
        setIsValid(true);
        setIsEditing(false);
        // Pass metadata so parent knows the sign and resolution
        onChangeRef.current?.(unsignedValue, { signed: finalSigned, bits: finalBits });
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

          // Clear editing state
          setEditingBits(null);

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

  const handleBitToggle = (bitIndex: number) => {
    if (locked || type === 'float') return; // Only allow bit toggling for integers

    // Toggle the bit
    const newValue = intValue ^ (1n << BigInt(bitIndex));

    // Mask to current bits
    const mask = (1n << BigInt(bits)) - 1n;
    const maskedValue = newValue & mask;

    // Pass metadata so parent knows the sign and resolution
    onChangeRef.current?.(maskedValue, { signed, bits });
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
          {displayValue}
        </div>
      )}
      <div className={styles.analysis} style={{ opacity: isEditing ? 0.6 : 0.8 }}>
        <div className={styles.info}>
          {hoveredBit !== null ? (
            <span>BIT {hoveredBit + 1}</span>
          ) : (
            <>
              <span>{bits} BIT</span>
              {type !== 'float' && <span>{getSignLabel()}</span>}
            </>
          )}
        </div>
        {type === 'integer' && (
          <CompactBits
            bits={displayBits}
            intValue={maskedIntValue}
            onBitToggle={locked ? undefined : handleBitToggle}
            onBitHover={setHoveredBit}
          />
        )}
      </div>
    </div>
  );
}

export const CompactNumberInput = memo(CompactNumberInputComponent);
