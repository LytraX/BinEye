/**
 * The calculator's operations sidebar: the shared panel (features/node-canvas/picker/) with Words'
 * nodes. A click (or Enter, or Space) adds a node in a free spot of the visible area; a drag adds it
 * where it's dropped. A Number Link asks for its number sheet first, at its row or at the drop.
 *
 * Its width, whether it's open, the folded groups and the pins are preferences (words-settings.ts),
 * not the document's.
 */
import { memo, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { Point } from '@shared/tools/words/domain/sheet';
import { useTranslation } from '@i18n';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { OpsSidebar } from '@features/node-canvas/picker/ops-sidebar';
import { OpsSidebarToggles } from '@features/node-canvas/picker/ops-sidebar-toggles';
import type { SidebarSlots } from '@features/node-canvas/picker/ops-sidebar-parts';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { useActiveSheetId, useNumberSheetList } from '@/words/stores/sheet-hooks';
import { setCalculatorSidebarSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
import type { PaletteEntry } from '@/words/features/calculator/node-types/palette';
import {
  calculatorEntries,
  calculatorGroups,
  entryMark,
  entryTrail,
  type CalculatorEntry,
} from './sidebar-entries';
import { getOptimalNodePosition } from './utils';

/** How many times the toolbar asked for the search: each ask focuses the search box */
const useSearchAsks = create(() => 0);

/** The sidebar's toggle and its search, the toolbar's first controls */
export function CalculatorSidebarToggles() {
  const open = useWordsSettingsStore(s => s.sheets.calculator.picker.open);
  return (
    <OpsSidebarToggles
      open={open}
      onOpenChange={next => setCalculatorSidebarSetting('open', next)}
      onSearch={() => {
        setCalculatorSidebarSetting('open', true);
        useSearchAsks.setState(asks => asks + 1, true);
      }}
    />
  );
}

const SLOTS: SidebarSlots<CalculatorEntry> = { mark: entryMark, trail: entryTrail };

/** A Number Link that waits for its number sheet */
interface LinkAsk {
  /** Its number: a new ask opens a menu of its own, which the click ending a drag doesn't close */
  id: number;
  entry: PaletteEntry;
  /** Where the choice opens: the entry's row, or the drop's point */
  anchor: HTMLElement | ReturnType<typeof virtualAnchor>;
  /** Where the node goes: where it was dropped; a free spot when it was clicked */
  at: Point | null;
}

/** The number sheets a Number Link can read: one chosen adds the link, closed without adds nothing */
function NumberSheetMenu({
  ask,
  onChoose,
  onClose,
}: {
  ask: LinkAsk;
  onChoose: (sheetId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sheets = useNumberSheetList();
  return (
    <ContextMenu
      open
      anchorEl={ask.anchor}
      placement={ask.at ? 'bottom-start' : 'right-start'}
      onClose={onClose}
    >
      <ContextMenu.Surface
        title={t('tools.words.nodes.linkNumber')}
        display="flex"
        flexWrap="wrap"
        gap={0.5}
      >
        {({ closeMenu }) =>
          sheets.length === 0
            ? t('tools.words.nodes.linkNumberNone')
            : sheets.map(sheet => (
                <SheetSelectionChip
                  key={sheet.id}
                  sheet={sheet}
                  onClick={() => {
                    onChoose(sheet.id);
                    closeMenu();
                  }}
                />
              ))
        }
      </ContextMenu.Surface>
    </ContextMenu>
  );
}

/** Without props, and so out of the sheet's renders: a node dragged or the sheet panned draws no row */
export const CalculatorSidebar = memo(function CalculatorSidebar() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const settings = useWordsSettingsStore(s => s.sheets.calculator.picker);
  const searchAsk = useSearchAsks();
  const entries = useMemo(() => calculatorEntries(t), [t]);
  const groups = useMemo(() => calculatorGroups(t), [t]);
  const [ask, setAsk] = useState<LinkAsk | null>(null);
  // The choice is for the sheet it was asked on
  const activeSheetId = useActiveSheetId();
  useEffect(() => setAsk(null), [activeSheetId]);

  const add = (entry: PaletteEntry, at: Point | null, sheetId: string | null = null) => {
    const { width, height } = entry.minSize;
    const position = at ?? getOptimalNodePosition(engine, getCalculatorNodes(), width, height);
    if (position) useCalculatorStore.getState().addNode(entry.create(position, sheetId));
  };
  const addOrAsk = (entry: PaletteEntry, at: Point | null, anchor: LinkAsk['anchor']) => {
    if (entry.numberSheet) setAsk(last => ({ id: (last?.id ?? 0) + 1, entry, at, anchor }));
    else add(entry, at);
  };

  return (
    <>
      <OpsSidebar
        entries={entries}
        groups={groups}
        settings={settings}
        onSetting={setCalculatorSidebarSetting}
        searchAsk={searchAsk}
        onAdd={({ palette }, row) => addOrAsk(palette, null, row)}
        onDrop={({ palette }, { world, client }) => addOrAsk(palette, world, virtualAnchor(client))}
        slots={SLOTS}
      />
      {ask && (
        <NumberSheetMenu
          key={ask.id}
          ask={ask}
          onChoose={sheetId => add(ask.entry, ask.at, sheetId)}
          onClose={() => setAsk(null)}
        />
      )}
    </>
  );
});
