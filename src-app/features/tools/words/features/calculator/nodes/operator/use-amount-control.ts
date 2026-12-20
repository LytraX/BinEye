/**
 * The amount control of an amount operation (OPERATION.md, "Amounts", "The node body"): the
 * stepper's range, its shown number, and whether the amount port has taken it over. Derived
 * from the node's stored `amount` and its port values, read through the sheet's memoized
 * values; `useShallow` keeps the body from re-rendering when a value elsewhere in the sheet
 * changes what this node does not show.
 */
import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { amountControlFor, OperationNode } from '@shared/tools/words/node-types/operation/model';
import { selectSheetValues } from '../../hooks/sheet-values';

export function useAmountControl(node: OperationNode) {
  const sheetId = useCalculatorStore(state => state.sheetId);
  const updateOperationAmount = useCalculatorStore(state => state.updateOperationAmount);

  const control = useDocumentStore(
    useShallow(state =>
      amountControlFor(node, selectSheetValues(state, sheetId).ports.get(node.id))
    )
  );

  const setAmount = useCallback(
    (amount: number) => updateOperationAmount(node.id, amount),
    [node.id, updateOperationAmount]
  );

  return { control, setAmount };
}
