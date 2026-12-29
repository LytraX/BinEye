/**
 * The number sheets a Number Link can read, asked before one is added: from the sidebar, beside its
 * row or where it was dropped, and from the canvas's popover, at the point.
 */
import { useTranslation } from '@i18n';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import type { virtualAnchor } from '@ui/menu/virtual-anchor';
import { SheetSelectionChip } from '@/words/ui/sheet-selection-chip';
import { useNumberSheetList } from '@/words/stores/sheet-hooks';

export type NumberSheetAnchor = HTMLElement | ReturnType<typeof virtualAnchor>;

/** One chosen goes to `onChoose`; closed without a choice adds nothing */
export function NumberSheetMenu({
  anchor,
  beside = false,
  onChoose,
  onClose,
}: {
  anchor: NumberSheetAnchor;
  /** Open at the right of the anchor (a row), not under it (a point) */
  beside?: boolean;
  onChoose: (sheetId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sheets = useNumberSheetList();
  return (
    <ContextMenu
      open
      anchorEl={anchor}
      placement={beside ? 'right-start' : 'bottom-start'}
      onClose={onClose}
    >
      <ContextMenu.Surface
        {...hintProps({ help: t('tools.words.nodes.linkNumber') })}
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
