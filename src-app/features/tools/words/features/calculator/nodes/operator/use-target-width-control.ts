/**
 * The target-width control of a width operation (OPERATION.md, "Width and sign", "The node
 * body"): the stored target, or unset, and A's own width to mark in the list. Read through the
 * sheet's memoized values like the amount control; `useShallow` keeps the body from re-rendering
 * when a value elsewhere in the sheet changes.
 */
import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Resolution } from '@shared/format/words';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import {
  OperationNode,
  targetWidthControlFor,
} from '@shared/tools/words/node-types/operation/model';
import { selectSheetValues } from '../../hooks/sheet-values';

export function useTargetWidthControl(node: OperationNode) {
  const sheetId = useCalculatorStore(state => state.sheetId);
  const updateOperationTargetBits = useCalculatorStore(state => state.updateOperationTargetBits);

  const control = useDocumentStore(
    useShallow(state =>
      targetWidthControlFor(node, selectSheetValues(state, sheetId).ports.get(node.id))
    )
  );

  const setTargetBits = useCallback(
    (targetBits: Resolution) => updateOperationTargetBits(node.id, targetBits),
    [node.id, updateOperationTargetBits]
  );

  return { control, setTargetBits };
}
