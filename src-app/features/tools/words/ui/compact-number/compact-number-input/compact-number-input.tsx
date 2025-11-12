import { memo, useState, useEffect, useRef, useMemo } from 'react';
import cc from 'classcat';
import { BitIntResolution, BlockType, SignMode } from '@shared/tools/words/domain/blocks';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import { CompactBits } from '../shared/compact-bits';
import {
  determineOptimalSignAndResolution,
  pickFloatResolution,
  getWidthFromBits,
  getFontSize,
  getSignLabel,
} from '../shared/utils';
import styles from '../shared/compact-number-input.module.scss';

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
  const viewRef = useRef<HTMLDivElement>(null);
  const capturedViewHeightRef = useRef<number | null>(null);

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

  const fontSize = getFontSize(isEditing ? value : displayValue, width);

  const handleViewClick = () => {
    if (locked) return;

    // Capture the view's unscaled height BEFORE switching to edit mode
    // offsetHeight gives the layout height before CSS transforms are applied
    if (viewRef.current) {
      capturedViewHeightRef.current = viewRef.current.offsetHeight;
    }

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
      // If we have a captured view height, use it directly
      if (capturedViewHeightRef.current !== null) {
        const finalHeight = Math.round(capturedViewHeightRef.current);
        inputRef.current.style.height = `${finalHeight}px`;
        inputRef.current.style.minHeight = `${finalHeight}px`;
        // Clear the captured height after using it
        capturedViewHeightRef.current = null;
        return;
      }

      // Otherwise, calculate from scrollHeight for dynamic resizing as user types
      // Reset height to auto first to get accurate measurements
      inputRef.current.style.height = 'auto';
      inputRef.current.style.minHeight = 'auto';

      // Measure the unscaled content height; scrollHeight expands with wrapped text but ignores borders
      const textareaNaturalHeight = inputRef.current.scrollHeight;
      const style = window.getComputedStyle(inputRef.current);
      const borderTop = parseFloat(style.borderTopWidth) || 0;
      const borderBottom = parseFloat(style.borderBottomWidth) || 0;
      const finalHeight = Math.round(textareaNaturalHeight + borderTop + borderBottom);

      // Set both height and minHeight to the same value
      inputRef.current.style.height = `${finalHeight}px`;
      inputRef.current.style.minHeight = `${finalHeight}px`;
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
      // When props are provided, validation is locked to them.
      if (propBits != null && propSigned != null) {
        const validation = validateMultibaseNumber(newValue, {
          base,
          bits: propBits,
          signed: propSigned ? 'signed' : 'unsigned',
        });
        setIsValid(validation.isValid);
        // No adaptation needed.
        return;
      }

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

      if (validation.isValid && validation.value !== undefined) {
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
          ref={viewRef}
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
              {type !== 'float' && <span>{getSignLabel(signed)}</span>}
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
