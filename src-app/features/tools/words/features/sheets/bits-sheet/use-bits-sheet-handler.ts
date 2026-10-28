import { useCallback, useEffect, useMemo, useRef } from 'react';
import { BitIntResolution, BlockType, FlagOptions } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { MinimapScrollPosition } from '@/words/ui/blocks-minimap';
import { useBitsStore } from '@/words/stores/bits-store';
import { selectSheetView, useViewStateStore } from '@/words/stores/view-state-store';
import { onBeforeSessionFlush } from '@/words/stores/persistence';
import { selectHasFlag, useRows } from '@/words/stores/number-sheet-hooks';
import { NumGroupRef, rowScrollKey } from '../../num-group';
import { createKeyedDebounce } from './keyed-debounce';

/** How long after the last scroll of a row (or the sheet) its position is saved */
const SAVE_SCROLL_MS = 300;

export function useBitsSheetHandler() {
  const sheetId = useBitsStore(state => state.sheetId);
  const shown = useBitsStore(state => state.shown);
  const hasVerticalScroll = useBitsStore(state => state.hasVerticalScroll);
  const setHasVerticalScroll = useBitsStore(state => state.setHasVerticalScroll);
  const rows = useRows(sheetId);
  // The saved vertical position, read each time a sheet is shown (the same one too, after a load);
  // the rows read their own (`NumGroup`)
  const savedVerticalPosition = useMemo(
    () => selectSheetView(useViewStateStore.getState(), sheetId).scroll.vertical,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheetId, shown]
  );
  const blocksScrollableRef = useRef<HTMLDivElement>(null);
  /** The rows by their scroll key */
  const numbersGroupRefs = useRef<Map<string, NumGroupRef>>(new Map());
  const numberRefSetters = useRef<Map<string, (el: NumGroupRef | null) => void>>(new Map());
  // The sheet, for the scroll handlers (which stay the same functions)
  const sheetIdRef = useRef(sheetId);
  sheetIdRef.current = sheetId;
  // One debounced writer per row and one for the vertical position (B18), keyed by sheet too
  const writers = useMemo(() => createKeyedDebounce(SAVE_SCROLL_MS), []);

  // Pending positions are written before a sheet is shown (and its saved positions read), so they
  // land on the sheet that was scrolled and the restore sees them; and when the view unmounts
  useEffect(() => {
    const unsubscribe = useBitsStore.subscribe((state, prev) => {
      if (state.shown !== prev.shown || state.sheetId !== prev.sheetId) {
        writers.flush();
      }
    });
    // A reload or close within the debounce still saves the position
    const unregister = onBeforeSessionFlush(writers.flush);

    return () => {
      unsubscribe();
      unregister();
      writers.flush();
    };
  }, [writers]);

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

  const saveRowPosition = useCallback(
    (id: SheetId, key: string, ratio: number | null) => {
      // A row that doesn't scroll keeps its saved position
      if (ratio === null) {
        return;
      }
      writers.schedule(`${id} ${key}`, () =>
        useViewStateStore.getState().setBlocksScroll(id, [key], ratio)
      );
    },
    [writers]
  );

  /**
   * The user scrolled a row. With ScrLock on, every other row is set to the same `scrollLeft`
   * (px, as the thumb drag did); those scrolls aren't reported back, so they don't sync again.
   */
  const handleRowScroll = useCallback(
    (type: BlockType, bits: BitIntResolution, position: MinimapScrollPosition) => {
      const id = sheetIdRef.current;
      const ownKey = rowScrollKey(type, bits);
      saveRowPosition(id, ownKey, position.ratio);

      if (!selectHasFlag(useViewStateStore.getState(), id, FlagOptions.ScrollLockHorizontal)) {
        return;
      }

      numbersGroupRefs.current.forEach((row, key) => {
        if (key !== ownKey) {
          const synced = row.syncTo(position.px);
          if (synced) {
            saveRowPosition(id, key, synced.ratio);
          }
        }
      });
    },
    [saveRowPosition]
  );

  const handleVerticalScroll = useCallback(
    ({ ratio }: MinimapScrollPosition) => {
      const id = sheetIdRef.current;
      if (ratio !== null) {
        writers.schedule(`${id} vertical`, () =>
          useViewStateStore.getState().setVerticalScroll(id, ratio)
        );
      }
    },
    [writers]
  );

  return {
    sheetId,
    shown,
    blocksScrollableRef,
    setNumberRef,
    rows,
    savedVerticalPosition,
    hasVerticalScroll,
    setHasVerticalScroll,
    handleRowScroll,
    handleVerticalScroll,
  };
}
