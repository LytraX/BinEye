import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import {
  getCalculatorNodes,
  useCalculatorPaletteMenu,
  useCalculatorStore,
  useNumberSheetList,
} from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import {
  PaletteButton,
  paletteButtonBars,
  PaletteEntry,
} from '@/words/features/calculator/node-types/palette';
import { getOptimalNodePosition } from './utils';

/**
 * The menu of one toolbar button (opened by a click, or by dropping the button on the canvas):
 * a group's entries (mappers, selectors, monitors), or the number sheets a Number Link can read.
 * Each button has its own menu instance: a click on another button closes this one (click away)
 * and opens that one.
 */
function PaletteButtonMenu({ button }: { button: PaletteButton }) {
  const { t } = useTranslation();
  const sheets = useNumberSheetList();
  const addNode = useCalculatorStore(state => state.addNode);
  const engine = useCalculatorEngine();
  const {
    anchorEl,
    dropPosition,
    button: openButton,
    hidePaletteMenu,
  } = useCalculatorPaletteMenu();
  const isOpened = Boolean(anchorEl) && openButton === button.id;

  const addEntryNode = (entry: PaletteEntry, sheetId: string | null) => {
    // Use drop position if available (from drag-drop), otherwise find optimal position (from click)
    const position =
      dropPosition ??
      getOptimalNodePosition(
        engine,
        getCalculatorNodes(),
        entry.minSize.width,
        entry.minSize.height
      );
    if (!position) return;

    addNode(entry.create(position, sheetId));
  };

  const handleNewNode = (entry: PaletteEntry) => () => addEntryNode(entry, null);

  const handleLinkToNumberSheet =
    (entry: PaletteEntry, sheetId: string, closeMenu: () => void) => () => {
      addEntryNode(entry, sheetId);
      closeMenu();
    };

  // ContextMenu clones each child: no `false` children
  let content: ReactElement[] = [];
  if (button.type === 'menu') {
    content = button.entries.map(entry => (
      <ContextMenu.Item
        key={entry.id}
        label={entry.nameKey ? `${t(entry.labelKey)}  ${t(entry.nameKey)}` : t(entry.labelKey)}
        onAction={handleNewNode(entry)}
      />
    ));
  } else {
    const { entry } = button;
    content = [
      <ContextMenu.Surface
        key="number-sheets"
        title={t('tools.words.nodes.linkNumber')}
        display="flex"
        flexWrap="wrap"
        gap={0.5}
      >
        {({ closeMenu }) =>
          sheets.map(sheet => (
            <SheetSelectionChip
              key={`number-link-menu-${sheet.id}`}
              sheet={sheet}
              selected={false}
              onClick={handleLinkToNumberSheet(entry, sheet.id, closeMenu)}
            />
          ))
        }
      </ContextMenu.Surface>,
    ];
  }

  return (
    <ContextMenu anchorEl={anchorEl} open={isOpened} onClose={() => hidePaletteMenu(button.id)}>
      {content}
    </ContextMenu>
  );
}

/** The menus of the toolbar buttons that have one */
export function PaletteMenus() {
  const buttons = paletteButtonBars()
    .flat()
    .filter(button => button.type === 'menu' || button.entry.numberSheet);
  return (
    <>
      {buttons.map(button => (
        <PaletteButtonMenu key={button.id} button={button} />
      ))}
    </>
  );
}
