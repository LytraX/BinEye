/**
 * A float operation's body controls (FLOAT_OPERATION.md, "The node body"): the format control's
 * state, the red dots' tooltips, and the setters (format, rounding, and the conversions' `FCVT`
 * target format and `FTOI` "Unsigned result"). Read through the sheet's memoized values like
 * the target-width control; `useShallow` over primitives keeps the body from re-rendering when a
 * value elsewhere in the sheet changes.
 */
import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { StoredFloatFormat, StoredFloatRounding } from '@shared/format/document';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import type { PortDescription } from '@features/node-canvas/geometry/ports';
import {
  floatFormatControlFor,
  floatInvalidDescriptions,
  OperationNode,
} from '../../node-types/operation/model';
import { selectSheetValues } from '../../hooks/sheet-values';

export function useFloatControls(node: OperationNode) {
  const sheetId = useCalculatorStore(state => state.sheetId);
  const updateOperationFormat = useCalculatorStore(state => state.updateOperationFormat);
  const updateOperationRounding = useCalculatorStore(state => state.updateOperationRounding);
  const updateOperationTargetFormat = useCalculatorStore(
    state => state.updateOperationTargetFormat
  );
  const updateOperationUnsigned = useCalculatorStore(state => state.updateOperationUnsigned);

  const formatControl = useDocumentStore(
    useShallow(state =>
      floatFormatControlFor(node, selectSheetValues(state, sheetId).ports.get(node.id))
    )
  );

  // The tooltips as one string, so the selector's answer compares by value
  const invalidKey = useDocumentStore(state =>
    JSON.stringify([
      ...floatInvalidDescriptions(node, selectSheetValues(state, sheetId).ports.get(node.id)),
    ])
  );
  const invalidDescriptions = useMemo(
    () => new Map(JSON.parse(invalidKey) as [string, PortDescription][]),
    [invalidKey]
  );

  const setFormat = useCallback(
    (format: StoredFloatFormat | null) => updateOperationFormat(node.id, format),
    [node.id, updateOperationFormat]
  );
  const setRounding = useCallback(
    (rounding: StoredFloatRounding) => updateOperationRounding(node.id, rounding),
    [node.id, updateOperationRounding]
  );

  const setTargetFormat = useCallback(
    (targetFormat: StoredFloatFormat) => updateOperationTargetFormat(node.id, targetFormat),
    [node.id, updateOperationTargetFormat]
  );
  const setUnsigned = useCallback(
    (unsigned: boolean) => updateOperationUnsigned(node.id, unsigned),
    [node.id, updateOperationUnsigned]
  );

  return {
    formatControl,
    invalidDescriptions,
    setFormat,
    setRounding,
    setTargetFormat,
    setUnsigned,
  };
}
