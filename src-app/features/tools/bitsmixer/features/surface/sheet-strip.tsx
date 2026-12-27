/**
 * BitsMixer's sheet tabs (UI.md, "Sheets") use the shared strip over the document's sheets.
 * A click shows a sheet, a double-click renames it, a drag gives it another place, the
 * `+` adds one ("Sheet 2", ...), the `×` closes one, asking first when it has nodes or frames. The strip
 * always keeps one sheet: the last has no `×`. While a chain's definition is open, the breadcrumb
 * takes the active sheet's place. A right-click on a tab opens its menu: *Collapse
 * all into a chain* (every node of the sheet but its File nodes into one chain, bitsmixer-chains.md
 * 1.6), on the sheet it shows first. Until the document is there, the empty sheet's tab has no new
 * name, and the `+` waits (to-document.ts).
 */
import { useState } from 'react';
import { ContextMenu } from '@ui/menu';
import { collapseAll } from '@/bitsmixer/stores/chain-actions';
import { useTranslation } from 'react-i18next';
import { themeCssColor } from '@shared/theme/theme';
import { TabStrip, type TabMenuAnchor, useSheetClosePrompt } from '@ui/tab-strip';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { nameTaken } from '@shared/utils/names';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import {
  toDocument,
  useDocumentPlaced,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/to-document';
import { saveSheetChain } from './save-sheet-chain';
import { placeInOrder } from './drawn-order';
import { BreadcrumbBar, BreadcrumbParts } from './breadcrumb';

const ACCENT = themeCssColor('tools.bitsmixer.sheet.accent');

/** What a sheet has (the one shown: its store's) */
function contentOf(id: string): Partial<Pick<SheetState, 'nodes' | 'frames'>> {
  const { activeId, held } = useSheetsStore.getState();
  return id === activeId ? useSheetStore.getState() : (held[id] ?? {});
}

/** How many nodes Collapse all would take: every node but the File nodes */
const nodeCountOf = (id: string) => contentOf(id).nodes?.filter(n => n.kind !== 'file').length ?? 0;

export function SheetStrip() {
  const { t } = useTranslation();
  const promptClose = useSheetClosePrompt();
  const tabs = useSheetsStore(s => s.tabs);
  const activeId = useSheetsStore(s => s.activeId);
  const documentLoad = useSheetsStore(s => s.documentLoad);
  const [menu, setMenu] = useState<{ id: string; at: TabMenuAnchor } | null>(null);
  const open = useOpenChain(s => s.levels.length > 0);
  const isPlaced = useDocumentPlaced();
  // A chain's definition open: the breadcrumb leads the row, the other sheets stay its tabs, none
  // of them active
  const shown = open ? tabs.filter(tab => tab.id !== activeId) : tabs;

  const confirmClose = (id: string, proceed: () => void) => {
    const { nodes = [], frames = [] } = contentOf(id);
    const name = tabs.find(tab => tab.id === id)?.displayName ?? '';
    if (nodes.length)
      promptClose(t('tools.bitsmixer.sheets.close', { name, count: nodes.length }), proceed);
    else if (frames.length)
      promptClose(t('tools.bitsmixer.sheets.closeFrames', { name, count: frames.length }), proceed);
    else proceed();
  };

  const rename = (id: string, name: string) => {
    const others = useSheetsStore.getState().tabs.filter(tab => tab.id !== id);
    if (
      nameTaken(
        name,
        others.map(tab => tab.displayName)
      )
    )
      return t('ui.names.sheetTaken', { name });
    useSheetsStore.getState().rename(id, name);
    return null;
  };

  const at = menu?.at;
  const menuAnchor = at && ('x' in at ? virtualAnchor(at) : at);

  return (
    <>
      <TabStrip
        tabs={shown.map(tab => ({
          id: tab.id,
          title: tab.displayName,
          color: ACCENT,
          data: { 'data-sheet-tab': tab.id },
          closeData: { 'data-sheet-tab-close': tab.id },
        }))}
        activeId={open ? null : activeId}
        onActivate={id => useSheetsStore.getState().select(id)}
        onMove={(id, index) => {
          const place = placeInOrder(
            tabs.map(tab => tab.id),
            shown.map(tab => tab.id),
            id,
            index
          );
          useSheetsStore.getState().move(id, place);
        }}
        scope={String(documentLoad)}
        size="regular"
        label={t('ui.sheetTabs.label')}
        closeLabel={t('ui.sheetTabs.close')}
        closable={tabs.length > 1}
        onClose={id => useSheetsStore.getState().close(id)}
        confirmClose={confirmClose}
        onRename={isPlaced ? rename : undefined}
        emptyTitleError={t('ui.sheetTabs.emptyTitle')}
        onMenu={(id, at) => setMenu({ id, at })}
        add={{
          onClick: () => void toDocument(() => void useSheetsStore.getState().add()),
          label: t('ui.sheetTabs.add'),
          data: { 'data-sheet-tab-add': '' },
        }}
        data={{ 'data-bm-sheet-tabs': '' }}
        lead={open ? <BreadcrumbParts /> : undefined}
        trail={open ? <BreadcrumbBar /> : undefined}
      />
      {menu && menuAnchor && (
        <ContextMenu
          open
          anchorEl={menuAnchor}
          placement="bottom-start"
          onClose={() => setMenu(null)}
        >
          <ContextMenu.Item
            label={t('tools.bitsmixer.collapse.all')}
            disabled={nodeCountOf(menu.id) === 0}
            onAction={() => {
              const id = menu.id;
              setMenu(null);
              if (id !== useSheetsStore.getState().activeId || open)
                useSheetsStore.getState().select(id);
              collapseAll();
            }}
          />
          <ContextMenu.Item
            label={t('tools.bitsmixer.collapse.saveAsChain')}
            disabled={nodeCountOf(menu.id) === 0}
            onAction={() => {
              const { id } = menu;
              setMenu(null);
              saveSheetChain(id);
            }}
          />
        </ContextMenu>
      )}
    </>
  );
}
