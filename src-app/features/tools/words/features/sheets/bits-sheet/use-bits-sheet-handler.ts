import { useCallback, useEffect, useMemo, useRef } from 'react';
import debounce from 'lodash.debounce';
import { BitIntResolution, BlockType, FlagOptions } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { useBitsStore } from '@/words/stores/bits-store';
import { selectSheetView, useViewStateStore } from '@/words/stores/view-state-store';
import { NumberRow, selectHasFlag, useRows } from '@/words/stores/number-sheet-hooks';
import { NumGroupRef } from '../../num-group';

export function useBitsSheetHandler() {
  const sheetId = useBitsStore(state => state.sheetId);
  const shown = useBitsStore(state => state.shown);
  const hasVerticalScroll = useBitsStore(state => state.hasVerticalScroll);
  const setHasVerticalScroll = useBitsStore(state => state.setHasVerticalScroll);
  const rows = useRows(sheetId);
  // The saved positions the scrollers start from, read when the sheet is shown; the view writes
  // later positions to the view state without reading them back
  const scroll = useMemo(
    () => selectSheetView(useViewStateStore.getState(), sheetId).scroll,
    // `shown`: read again each time a sheet is shown, the same one too (after a load)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheetId, shown]
  );
  const blocksScrollableRef = useRef<HTMLDivElement>(null);
  const numbersGroupRefs = useRef<Map<string, NumGroupRef | null>>(new Map());
  const numberRefSetters = useRef<Map<string, (el: NumGroupRef | null) => void>>(new Map());
  // The sheet and its rows, for the scroll handlers (which stay the same functions)
  const sheetIdRef = useRef(sheetId);
  sheetIdRef.current = sheetId;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const hasScrollLock = useCallback(
    () =>
      selectHasFlag(
        useViewStateStore.getState(),
        sheetIdRef.current,
        FlagOptions.ScrollLockHorizontal
      ),
    []
  );

  useEffect(() => {
    numbersGroupRefs.current.forEach((_ref, key) => {
      const exists = rows.integers.find(row => `int-${row.bits}` === key);

      if (!exists && key !== 'color32') {
        numbersGroupRefs.current.delete(key);
      }
    });
  }, [rows]);

  /** One ref setter per row, the same function on every render */
  const setNumberRef = useCallback((key: string) => {
    let setter = numberRefSetters.current.get(key);

    if (!setter) {
      setter = (el: NumGroupRef | null) => {
        if (el) {
          numbersGroupRefs.current.set(key, el);
        } else {
          numbersGroupRefs.current.delete(key);
        }
      };
      numberRefSetters.current.set(key, setter);
    }

    return setter;
  }, []);

  const handleNumberHorizontalScroll = useCallback(
    (position: number) => {
      if (!hasScrollLock()) {
        return;
      }

      numbersGroupRefs.current.forEach(ref => {
        ref?.scrollTo(position);
      });
    },
    [hasScrollLock]
  );

  // One debounced writer for all rows (B18, task 35)
  const debouncedUpdateScroll = useMemo(
    () =>
      debounce(
        (id: SheetId, blocks: Pick<NumberRow, 'type' | 'bits'>[], position: number | null) => {
          useViewStateStore.getState().setBlocksScroll(
            id,
            blocks.map(({ type, bits }) => `${type}:${bits}`),
            position
          );
        },
        300
      ),
    []
  );

  // A row's horizontal position; each row binds its own type and bits (`NumGroup`)
  const handleNumberHorizontalUpdateScroll = useCallback(
    (type: BlockType, bits: BitIntResolution, position: number | null) => {
      if (hasScrollLock()) {
        debouncedUpdateScroll(sheetIdRef.current, rowsRef.current.all, position);
      } else {
        debouncedUpdateScroll(sheetIdRef.current, [{ type, bits }], position);
      }
    },
    [hasScrollLock, debouncedUpdateScroll]
  );

  const debouncedVerticalScroll = useMemo(
    () =>
      debounce((id: SheetId, position: number | null) => {
        useViewStateStore.getState().setVerticalScroll(id, position);
      }, 300),
    []
  );

  const handleVerticalScroll = useCallback(
    (position: number | null) => {
      debouncedVerticalScroll(sheetIdRef.current, position);
    },
    [debouncedVerticalScroll]
  );

  return {
    sheetId,
    blocksScrollableRef,
    setNumberRef,
    rows,
    scroll,
    hasVerticalScroll,
    setHasVerticalScroll,
    handleNumberHorizontalScroll,
    handleNumberHorizontalUpdateScroll,
    handleVerticalScroll,
  };
}
