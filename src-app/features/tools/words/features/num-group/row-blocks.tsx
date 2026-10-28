import { memo, useImperativeHandle } from 'react';
import { BitIntResolution, BlockType, BlockTypes } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { BitNum } from '../bitnum';
import { ColorNum } from '../colornum';
import { blocksWidth, rowParts } from './row-window';
import { useRowWindow } from './use-row-window';

export interface RowBlocksRef {
  /** Move the window to a position the row was just scrolled to */
  follow(left: number): void;
}

interface RowBlocksProps {
  ref?: React.Ref<RowBlocksRef>;
  sheetId: SheetId;
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  /** The portal box above the row (`null` until attached), for a row with one block */
  singleBlockPortal: HTMLElement | null;
  savedRatio?: number | null;
  /** Bumped each time a sheet is shown (the row's restore) */
  restoreKey: number;
  /** The row's focused block: rendered wherever it is */
  focusedIndex: number | null;
}

/**
 * The blocks of a row: those in or near its visible part and the focused one, with a spacer of
 * the right width for each run of the others. Row widths and scroll ranges are the same as with
 * every block rendered. Its own component, so a scroll renders only it and the blocks it mounts.
 */
function RowBlocksComponent({
  ref,
  sheetId,
  type,
  bits,
  blocksCount,
  scrollerRef,
  singleBlockPortal,
  savedRatio,
  restoreKey,
  focusedIndex,
}: RowBlocksProps) {
  const { shownWindow, follow } = useRowWindow({
    scrollerRef,
    type,
    bits,
    count: blocksCount,
    savedRatio,
    restoreKey,
  });

  useImperativeHandle(ref, () => ({ follow }), [follow]);

  return rowParts(blocksCount, shownWindow, focusedIndex).map(part => {
    if (typeof part !== 'number') {
      return (
        <div
          key={`gap-${part.from}`}
          aria-hidden
          style={{ flex: 'none', width: blocksWidth(type, bits, blocksCount, part.from, part.to) }}
        />
      );
    }

    return type === 'color32' ? (
      <ColorNum
        key={`color-${part}`}
        sheetId={sheetId}
        data-bits={bits}
        data-type={BlockTypes.Color32}
        data-index={part}
        index={part}
        bits={32}
        blocksCount={blocksCount}
      />
    ) : (
      <BitNum
        key={`number${bits}-block${part}`}
        sheetId={sheetId}
        data-bits={bits}
        data-type={BlockTypes.Integer}
        data-index={part}
        index={part}
        bits={bits}
        blocksCount={blocksCount}
        singleBlockPortal={blocksCount === 1 ? singleBlockPortal : undefined}
        showBits
        showBases
      />
    );
  });
}

export const RowBlocks = memo(RowBlocksComponent);
