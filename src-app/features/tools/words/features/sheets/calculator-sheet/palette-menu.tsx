import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { ContextMenu } from '@ui/menu';
import menuStyles from '@ui/menu/menu.module.scss';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import {
  getCalculatorNodes,
  useCalculatorPaletteMenu,
  useCalculatorStore,
  useNumberSheetList,
} from '@/words/stores';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import {
  PaletteButton,
  paletteButtonBars,
  PaletteEntry,
} from '@/words/features/calculator/node-types/palette';
import { getOptimalNodePosition } from './utils';

/**
 * A menu entry's menu item props (GATES.md, "Menus and toolbar"): an entry with a `nameKey` shows
 * the symbol column — its icon, or its mnemonic in a chip — and the name; the entries without one
 * stay the plain text items they have always been.
 */
export function entryItemProps(
  entry: PaletteEntry,
  t: (key: TranslationKey) => string
): { label: string; symbol?: ReactNode } {
  if (!entry.nameKey) return { label: t(entry.labelKey) };
  const Icon = entry.icon;
  return {
    label: t(entry.nameKey),
    symbol: Icon ? (
      // The icon reads as the node body's corner (GATES.md, "The icons"): the secondary text
      // colour for the outline, the entry's accent for the body tint, at full opacity
      <span
        style={{
          color: 'var(--joy-palette-text-secondary)',
          fill: nodeAccentColor(entry.colorToken),
        }}
      >
        <Icon />
      </span>
    ) : (
      // A chip is real text: the accessible name of the entry reads e.g. `ADD Add`
      <span className={menuStyles.menuItemChip}>{t(entry.labelKey)}</span>
    ),
  };
}

/**
 * The menu items for a menu button's entries: an entry that asks for `dividerBefore` gets the
 * menu's own divider above it (the Logic menu sets the composites apart from the gates, GATES.md
 * "Menus and toolbar"); entries without the flag render exactly as they did.
 * `ContextMenu` clones each child, so the list carries no `false` children.
 */
export function menuItemChildren(
  entries: readonly PaletteEntry[],
  t: (key: TranslationKey) => string,
  onPick: (entry: PaletteEntry) => () => void
): ReactElement[] {
  return entries.flatMap(entry => [
    ...(entry.dividerBefore ? [<ContextMenu.Divider key={`divider-${entry.id}`} />] : []),
    <ContextMenu.Item key={entry.id} {...entryItemProps(entry, t)} onAction={onPick(entry)} />,
  ]);
}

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
    content = menuItemChildren(button.entries, t, handleNewNode);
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
