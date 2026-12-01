/**
 * BitsMixer's sheet tabs (UI.md, "Sheets"): Words' strip (`ui/sheet-tabs`) over the
 * document's sheets, in BitsMixer's colour. A click shows a sheet, a double-click renames it, the
 * `+` adds one ("Sheet 2", ...), the `×` closes one, asking first when it has nodes. The strip
 * always keeps one sheet: the last has no `×`. While a chain's definition is open, the row shows
 * the breadcrumb (breadcrumb.tsx) in their place. A right-click on a tab opens its menu: *Collapse
 * all into a chain* (every node of the sheet but its File nodes into one chain, bitsmixer-chains.md
 * 1.6), on the sheet it shows first.
 */
import React, { useRef, useState } from 'react';
import { ContextMenu } from '@ui/menu';
import { collapseAll } from '@/bitsmixer/stores/chain-actions';
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';
import { themeColor } from '@shared/theme/theme';
import type { FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { SheetTabs, tabColor } from '@ui/sheet-tabs/sheet-tabs';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { saveSheetChain } from './save-sheet-chain';
import { BreadcrumbBar, BreadcrumbParts } from './breadcrumb';

const ACCENT = themeColor('tools.bitsmixer.sheet.accent');

/** How many nodes a sheet has (the one shown: its store's) */
function nodeCount(id: string): number {
  const { activeId, held } = useSheetsStore.getState();
  return id === activeId ? useSheetStore.getState().nodes.length : (held[id]?.nodes.length ?? 0);
}

/** How many nodes Collapse all would take: every node but the File nodes */
function nodeCountOf(id: string): number {
  const { activeId, held } = useSheetsStore.getState();
  const nodes = id === activeId ? useSheetStore.getState().nodes : (held[id]?.nodes ?? []);
  return nodes.filter(n => n.kind !== 'file').length;
}

export function SheetStrip({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation();
  const { openDialog, closeDialog } = useDialogSystem();
  const tabs = useSheetsStore(s => s.tabs);
  const activeId = useSheetsStore(s => s.activeId);
  const scrollbarRef = useRef<FlexyScrollbarHandle>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // A chain's definition open: the breadcrumb takes the tabs' place
  const open = useOpenChain(s => s.levels.length > 0);
  // A chain's definition open: the breadcrumb leads the row, the other sheets stay its tabs, none
  // of them active
  const shown = open ? tabs.filter(tab => tab.id !== activeId) : tabs;
  const activeIndex = open
    ? -1
    : Math.max(
        0,
        tabs.findIndex(tab => tab.id === activeId)
      );

  const close = (id: string) => {
    const count = nodeCount(id);
    if (count === 0) {
      useSheetsStore.getState().close(id);
      return;
    }
    const name = tabs.find(tab => tab.id === id)?.displayName ?? '';
    openDialog({
      title: t('tools.bitsmixer.sheets.closeTitle'),
      content: t('tools.bitsmixer.sheets.close', { name, count }),
      icon: 'prompt',
      confirmText: t('tools.bitsmixer.sheets.closeConfirm'),
      confirmButtonProps: { color: 'danger' },
      onConfirm: () => {
        closeDialog();
        useSheetsStore.getState().close(id);
      },
      onCancel: () => undefined,
    });
  };

  const menuAnchor = menu && {
    getBoundingClientRect: () =>
      ({
        x: menu.x,
        y: menu.y,
        left: menu.x,
        top: menu.y,
        right: menu.x,
        bottom: menu.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  };

  return (
    <SheetTabs
      tabs={shown.map((tab, index) => ({
        id: tab.id,
        displayName: tab.displayName,
        color: tabColor(ACCENT, index === activeIndex),
      }))}
      activeIndex={activeIndex}
      onSelect={index => {
        const tab = shown[index];
        if (tab) useSheetsStore.getState().select(tab.id);
      }}
      closable={tabs.length > 1}
      onClose={close}
      onRename={(id, name) => useSheetsStore.getState().rename(id, name)}
      onTabContextMenu={(id, e) => setMenu({ id, x: e.clientX, y: e.clientY })}
      onAdd={() => {
        useSheetsStore.getState().add();
        // The new tab in view
        requestAnimationFrame(() => scrollbarRef.current?.scrollToEnd());
      }}
      scrollbarRef={scrollbarRef}
      data={{ 'data-bm-sheet-tabs': '' }}
      lead={open ? <BreadcrumbParts /> : undefined}
      trail={open ? <BreadcrumbBar /> : undefined}
    >
      {menu && menuAnchor && (
        <ContextMenu
          open
          anchorEl={menuAnchor as unknown as HTMLElement}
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
      {children}
    </SheetTabs>
  );
}
