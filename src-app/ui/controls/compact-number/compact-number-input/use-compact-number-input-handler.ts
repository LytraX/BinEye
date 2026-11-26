import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { BitIntResolution, SignMode } from '@shared/tools/words/domain/blocks';
import { clipboardManager } from '@shared/services/clipboard-manager';
import { extractRGBAColorPartFromKey } from '@utils/color/extract';
import { validateMultibaseNumber } from '@utils/integer/validate';
import { composePartialRGBAColor } from '@utils/color/compose';
import { validateFloatNumber } from '@utils/float/validate';
import { printToBase } from '@utils/integer/convert';
import { printToFloat } from '@utils/float/convert';
import { FloatStandard } from '@utils/float/types';
import {
  determineOptimalSignAndResolution,
  pickFloatResolution,
  getWidthFromBits,
  getFontSize,
  compactNumberDisplayBits,
} from '../shared/utils';
import { readSize, sizeHint } from '../shared/size-units';
import { type CompactNumberInputProps } from './types';

type SizeProblem = 'notWhole' | 'notSize';

export function useCompactNumberInputHandler({
  type,
  bits: propBits,
  displayBits: propDisplayBits,
  base,
  intValue,
  signed: propSigned,
  displaySigned: propDisplaySigned,
  locked = false,
  showAnalysis = true,
  showColor = false,
  colorPart,
  colorValue,
  maxNonAutoWidth,
  fixedWidth,
  spin,
  sizeUnits = false,
  onSizeProblem,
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
      const optimal = determineOptimalSignAndResolution(
        intValue,
        propSigned ?? propDisplaySigned,
        propBits
      );
      return {
        bits: propBits ?? compactNumberDisplayBits(optimal.resolution, propDisplayBits),
        signed: optimal.signed,
      };
    }
  }, [propBits, propDisplayBits, propSigned, propDisplaySigned, type, intValue]);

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
  // Sizes (task 144, `sizeUnits`): why the typed text isn't one, and the value it reads as
  const [sizeProblem, setSizeProblem] = useState<SizeProblem | null>(null);
  const [typedValue, setTypedValue] = useState<bigint | null>(null);

  /**
   * A typed integer: the field's own forms (an integer, `0x…` in its base) as now, then with
   * `sizeUnits` a size (`1 GiB`), in the same bounds; its problem when it's neither
   */
  const readInteger = useCallback(
    (text: string, options: Parameters<typeof validateMultibaseNumber>[1]) => {
      const v = validateMultibaseNumber(text, options);
      if (!sizeUnits || v.value !== undefined || text.trim() === '') {
        return { ...v, problem: null as SizeProblem | null };
      }
      const size = readSize(text);
      if (size.kind !== 'bytes') {
        return { ...v, isValid: false, value: undefined, problem: size.kind as SizeProblem };
      }
      const fits = size.value >= v.min && size.value <= v.max;
      return {
        ...v,
        isValid: fits,
        value: fits ? size.value : undefined,
        problem: null as SizeProblem | null,
      };
    },
    [sizeUnits]
  );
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
  const width = useMemo(
    () => fixedWidth ?? getWidthFromBits(displayBits),
    [displayBits, fixedWidth]
  );

  const styleWidth = showAnalysis ? `${width}px` : (maxNonAutoWidth ?? 'auto');

  const colorCssValue = useMemo(() => {
    if (!showColor || !colorPart) {
      return 'transparent';
    }

    const colorWordValue =
      bits === 8 ? Number(maskedIntValue) : extractRGBAColorPartFromKey(maskedIntValue, colorPart);

    return composePartialRGBAColor({ ...colorValue, [colorPart]: colorWordValue });
  }, [maskedIntValue, colorPart, colorValue, showColor, bits]);

  const fontSize = useMemo(
    () => getFontSize(isEditing ? value : displayValue, width),
    [isEditing, value, displayValue, width]
  );

  const handleViewClick = useCallback(() => {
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
  }, [locked]);

  const adjustTextareaHeight = useCallback(() => {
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
  }, []); // No dependencies - refs are stable

  // Auto-resize textarea when editing and value changes
  useEffect(() => {
    if (isEditing) {
      adjustTextareaHeight();
    }
  }, [value, isEditing, adjustTextareaHeight]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newValue = e.target.value;
      setValue(newValue);

      // Validate on change to update error state
      if (type === 'integer') {
        // When props are provided, validation is locked to them.
        if (propBits != null && propSigned != null) {
          const validation = readInteger(newValue, {
            base,
            bits: propBits,
            signed: propSigned ? 'signed' : 'unsigned',
          });
          setSizeProblem(validation.problem);
          setTypedValue(validation.value ?? null);
          setIsValid(validation.isValid);
          // No adaptation needed.
          return;
        }

        // In auto-adapt mode, validate with max resolution to allow any valid number
        const validationBits = propBits == null ? 1024 : bits;
        // When auto-adapting sign, use signed for validation (more permissive)
        const validationSigned: SignMode =
          propSigned == null ? 'signed' : signed ? 'signed' : 'unsigned';
        const validation = readInteger(newValue, {
          base,
          bits: validationBits,
          signed: validationSigned,
        });
        setSizeProblem(validation.problem);
        setTypedValue(validation.value ?? null);

        if (validation.value !== undefined) {
          // If auto-adapt mode, calculate required resolution and sign
          if (propBits == null || propSigned == null) {
            const optimal = determineOptimalSignAndResolution(
              validation.value,
              propSigned,
              propBits
            );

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
    },
    [type, propBits, propSigned, base, bits, signed, internalSigned, internalBits, readInteger]
  );

  const handleCommit = useCallback(() => {
    if (type === 'integer') {
      // In auto-adapt mode, validate with max resolution to allow any valid number
      const validationBits = propBits == null ? 1024 : bits;
      // When auto-adapting sign, use signed for validation (more permissive)
      const validationSigned: SignMode =
        propSigned == null ? 'signed' : signed ? 'signed' : 'unsigned';
      const validation = readInteger(value, {
        base,
        bits: validationBits,
        signed: validationSigned,
      });

      if (validation.isValid && validation.value !== undefined) {
        setSizeProblem(null);
        setTypedValue(null);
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
              onWidthWillChangeRef.current?.(widthDelta);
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
        onChangeRef.current?.(unsignedValue, {
          signed: finalSigned,
          bits: finalBits,
          source: 'text',
        });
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
              onWidthWillChangeRef.current?.(widthDelta);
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
  }, [
    type,
    propBits,
    propSigned,
    base,
    bits,
    signed,
    value,
    committedBits,
    committedSigned,
    readInteger,
  ]);

  /**
   * A spin step (task 123 fix 3, `spin` only): from the number typed (or the value while the text
   * isn't one), clamped, sent at once; while typing, the text becomes it and the editing goes on.
   * False when it was at its bound already
   */
  const stepBy = useCallback(
    (delta: number): boolean => {
      if (!spin || locked || type !== 'integer') return false;
      let from = Number(maskedIntValue);
      if (isEditing) {
        const typed = validateMultibaseNumber(value, {
          base,
          bits,
          signed: signed ? 'signed' : 'unsigned',
        });
        if (typed.value !== undefined) from = Number(typed.value);
      }
      from = Math.min(spin.max, Math.max(spin.min, from));
      const next = Math.min(spin.max, Math.max(spin.min, from + delta));
      if (next === from && !(isEditing && !isValid)) return false;
      const big = BigInt(next);
      if (isEditing) {
        const text = printToBase({ value: big, base, signed, bits });
        setValue(text);
        setLastValidValue(text);
        setIsValid(true);
      }
      onChangeRef.current?.(big & ((1n << BigInt(bits)) - 1n), {
        signed,
        bits,
        source: 'text',
      });
      return next !== from;
    },
    [spin, locked, type, maskedIntValue, isEditing, isValid, value, base, bits, signed]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (spin && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        const size = e.shiftKey ? (spin.bigStep ?? 8) : (spin.step ?? 1);
        stepBy(e.key === 'ArrowUp' ? size : -size);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        handleCommit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setIsEditing(false);
        setValue(lastValidValue);
        setIsValid(true);
        setSizeProblem(null);
        setTypedValue(null);
      }
    },
    [handleCommit, lastValidValue, spin, stepBy]
  );

  const handleBlur = useCallback(() => {
    if (!isValid) {
      // Fallback to last valid value on blur if invalid
      setValue(lastValidValue);
      setIsValid(true);
      setSizeProblem(null);
      setTypedValue(null);
    } else if (value !== lastValidValue) {
      // Only an edit is committed: focusing and leaving changes nothing (a commit would also
      // narrow an auto-adapting value's resolution)
      handleCommit();
    }
    setIsEditing(false);
  }, [isValid, value, lastValidValue, handleCommit]);

  const handleBitToggle = useCallback(
    (bitIndex: number) => {
      if (locked || type === 'float') return; // Only allow bit toggling for integers

      // Toggle the bit
      const newValue = intValue ^ (1n << BigInt(bitIndex));

      // Mask to current bits
      const mask = (1n << BigInt(bits)) - 1n;
      const maskedValue = newValue & mask;

      // Pass metadata so parent knows the sign and resolution
      onChangeRef.current?.(maskedValue, { signed, bits, source: 'bit' });
    },
    [locked, type, intValue, bits, signed]
  );

  // The owner hears why a typed text isn't a size, to say it in words
  const onSizeProblemRef = useRef(onSizeProblem);
  onSizeProblemRef.current = onSizeProblem;
  const problemText = sizeProblem ? value.trim() : '';
  useEffect(() => {
    onSizeProblemRef.current?.(sizeProblem ? { kind: sizeProblem, text: problemText } : null);
  }, [sizeProblem, problemText]);

  /**
   * The pill's size chip (`sizeUnits`): the value in the largest IEC unit that divides it, or the
   * typed text's, or why that isn't a size; null when there's nothing to say
   */
  const sizeChip = useMemo((): { hint: string } | { problem: SizeProblem } | null => {
    if (!sizeUnits || type !== 'integer') return null;
    if (isEditing && sizeProblem) return { problem: sizeProblem };
    let shown: bigint | null;
    if (isEditing && value !== lastValidValue) shown = typedValue;
    else {
      const top = 1n << BigInt(optimalState.bits - 1);
      shown =
        optimalState.signed && maskedIntValue & top
          ? maskedIntValue - (1n << BigInt(optimalState.bits))
          : maskedIntValue;
    }
    const hint = shown === null ? null : sizeHint(shown);
    return hint === null ? null : { hint };
  }, [
    sizeUnits,
    type,
    isEditing,
    sizeProblem,
    value,
    lastValidValue,
    typedValue,
    optimalState.bits,
    optimalState.signed,
    maskedIntValue,
  ]);

  const handleClipboardCopy = useCallback(() => {
    void clipboardManager.writeText(displayValue.toString());
  }, [displayValue]);

  return {
    type,
    bits,
    locked,
    value,
    signed,
    isEditing,
    isValid,
    width,
    styleWidth,
    fontSize,
    hoveredBit,
    setHoveredBit,
    inputRef,
    viewRef,
    displayValue,
    displayBits,
    showAnalysis,
    showColor,
    maskedIntValue,
    colorCssValue,
    colorPart,
    handleViewClick,
    handleChange,
    handleKeyDown,
    handleBlur,
    handleBitToggle,
    handleClipboardCopy,
    stepBy,
    sizeChip,
  };
}
