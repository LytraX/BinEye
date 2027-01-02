/**
 * The picker (bitsmixer-nodes.md 4.6, first half): BitsMixer's operations sidebar, the shared panel
 * (features/node-canvas/picker/ops-sidebar.tsx) with BitsMixer's entries and its own parts in the
 * panel's slots. An entry shows its input and output glyphs after its title; the inputs (a file) and
 * the monitors come first, each in a group of its own, a monitor with its icon in place of the
 * colour bar. A click adds the node in a free spot of the visible area.
 *
 * Its width, whether it's open, the folded groups and the pins are preferences (`bm-settings`), not
 * the document's.
 *
 * Chains (bitsmixer-chains.md 5.1, chain-entries.ts): a built-in chain in its category among the
 * ops; the *Chains* group, after the monitors, with the library's chains and, quietly, "In this
 * document"; its title's `+` is *New chain*, its `⋯` the library's place. A chain entry has the
 * chain mark before its title, its hover (chain-entry-hint.tsx, the checks run as it opens) and its
 * menu (a right-click, or its `⋯`: chain-entry-menu.tsx).
 *
 * Variables: the document's groups, each with a menu (variables-entry-menu.tsx); the title's `⋯`
 * opens all of them in the sidebar.
 */
import { memo, useDeferredValue, useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuEllipsis, LuPlus } from 'react-icons/lu';
import type { Point } from '@shared/domain/geometry';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { OpsSidebar } from '@features/node-canvas/picker/ops-sidebar';
import {
  GroupTool,
  PinnedIcon,
  RowAction,
  rowIconClass,
  type SidebarSlots,
} from '@features/node-canvas/picker/ops-sidebar-parts';
import { PortMarks } from '@features/node-canvas/picker/port-marks';
import { togglePinned } from '@shared/utils/sidebar-search';
import { newChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { ChainRow } from '@/bitsmixer/features/library/chain-row';
import { openLibraryPlace } from '@/bitsmixer/features/library/library-place';
import { usePanelAsks } from '@/bitsmixer/features/surface/panel-toggles';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { freeSpot } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { editVariables } from '@/bitsmixer/features/sidebar/edit-input';
import { toDocument } from '@/bitsmixer/features/sheets/bitsmixer-sheet/to-document';
import { addPicked } from '@/bitsmixer/features/variables/add-picked';
import { useChainEntries } from './chain-entries';
import { ChainEntryHint } from './chain-entry-hint';
import { ChainEntryMenu } from './chain-entry-menu';
import type { Entry } from './entry';
import { signatureMark } from './glyph';
import { useEntries } from './use-entries';
import { VariablesEntryMenu } from './variables-entry-menu';
import { arrangeChains, usePickerGroups } from './use-picker-groups';
import styles from './picker.module.scss';

/**
 * Each edit inside a chain gives the document another version of it, and with it other entries: all
 * the rows drawn again wait for what the edit itself draws, so a key held down there isn't slowed
 */
export function Picker() {
  const entries = useDeferredValue(useEntries());
  const anyChains = useChainEntries().rows.some(r => r.place !== 'category');
  return <PickerPanel entries={entries} anyChains={anyChains} />;
}

const hasMenu = ({ chain, variables }: Entry): boolean => !!chain || variables !== undefined;

const PickerPanel = memo(function PickerPanel({
  entries,
  anyChains,
}: {
  entries: Entry[];
  anyChains: boolean;
}) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const groups = usePickerGroups();
  const settings = useBmSettings(s => s.picker);
  const setPicker = useBmSettings(s => s.setPickerSetting);
  const searchAsk = usePanelAsks(s => s.search);
  const { open, pinned } = settings;
  // A chain entry's menu: the entry, and where it opens (its `⋯`, or the right-click's point)
  const [menu, setMenu] = useState<{
    entry: Entry;
    at: HTMLElement | { x: number; y: number };
  } | null>(null);
  // The entry whose menu the keys opened: Chrome follows the context menu key with a
  // `contextmenu` event at the row's middle, which mustn't move the menu off the row. A pointer
  // press clears it, so a right-click is never taken for one
  const keyMenu = useRef<string | null>(null);
  // The open menu's chain as listed now, so its items follow a change of the library or the
  // document while it's open; an entry that isn't listed closes it
  const menuEntry = menu ? entries.find(e => e.key === menu.entry.key) : undefined;
  const menuChain = menuEntry?.chain;
  const menuGroup = menuEntry?.node.kind === 'variables' ? menuEntry.node.group : undefined;
  useEffect(() => {
    if (menu && !menuEntry) setMenu(null);
  }, [menu, menuEntry]);

  const add = (entry: Entry, at?: Point) =>
    void toDocument(placed => {
      const store = useSheetStore.getState();
      const position = at ? placed(at) : freeSpot(engine, store.nodes, entry.node);
      addPicked(entry.node, position);
    });

  const slots: SidebarSlots<Entry> = {
    // A monitor shows its own icon in place of the colour bar
    mark: ({ node }) =>
      isMonitorKind(node.kind) ? (
        <MonitorIcon kind={node.kind} className={rowIconClass()} />
      ) : undefined,
    title: ({ chain, title, note }) =>
      chain && <ChainRow card={{ ...chain.version.card, name: title }} bar={false} note={note} />,
    trail: ({ inputs, outputs }) => (
      <PortMarks inputs={inputs.map(signatureMark)} outputs={outputs.map(signatureMark)} />
    ),
    end: (entry, isPinned) =>
      // Nothing, not false: the list puts its own pin there
      hasMenu(entry) ? (
        <>
          <RowAction
            shown={isPinned}
            className={cc([styles.entryMenu, isPinned && styles.entryMenuPinned])}
            aria-label={t('tools.bitsmixer.picker.chains.menu')}
            aria-expanded={menu?.entry.key === entry.key}
            data-picker-menu={entry.key}
            onClick={e => {
              e.stopPropagation();
              setMenu({ entry, at: e.currentTarget });
            }}
          >
            <LuEllipsis className={styles.entryMenuIcon} aria-hidden />
            {isPinned && <PinnedIcon className={styles.entryPinIcon} />}
          </RowAction>
          {entry.chain && (
            <ChainEntryHint chain={entry.chain} hidden={menu?.entry.key === entry.key} />
          )}
        </>
      ) : undefined,
    rowProps: entry =>
      hasMenu(entry)
        ? {
            className: styles.chainEntry,
            // Its hover says more (ChainEntryHint)
            ownHint: !!entry.chain,
            onPointerDown: () => {
              keyMenu.current = null;
            },
            onContextMenu: e => {
              e.preventDefault();
              if (keyMenu.current === entry.key) {
                keyMenu.current = null;
                return;
              }
              setMenu({ entry, at: { x: e.clientX, y: e.clientY } });
            },
            // Its menu: the context menu key, or Shift+F10
            onKeyDown: e => {
              if (isShortcut(e, 'menu.open')) {
                e.preventDefault();
                keyMenu.current = entry.key;
                setMenu({ entry, at: e.currentTarget });
              }
            },
          }
        : undefined,
    // The first of the document's own chains: "In this document" goes before it
    before: (entry, group) =>
      group.key === 'chains' &&
      entry === group.entries.find(e => e.inDocument) && (
        <div className={styles.subgroup} data-picker-subgroup="document">
          {t('tools.bitsmixer.picker.chains.inDocument')}
        </div>
      ),
    groupTools: group => {
      if (group === 'variables')
        return (
          <GroupTool
            label={t('tools.bitsmixer.sidebar.edit')}
            data-bm-variables-open
            onClick={() => editVariables('panel')}
          >
            <LuEllipsis aria-hidden />
          </GroupTool>
        );
      return (
        group === 'chains' && (
          <>
            <GroupTool
              label={t('tools.bitsmixer.chainEdit.newChain')}
              hint={t('tools.bitsmixer.chainEdit.newChainHint')}
              data-bm-new-chain
              onClick={() => void toDocument(newChain)}
            >
              <LuPlus aria-hidden />
            </GroupTool>
            <GroupTool
              label={t('tools.bitsmixer.picker.chains.library')}
              data-bm-library-open
              onClick={() => openLibraryPlace()}
            >
              <LuEllipsis aria-hidden />
            </GroupTool>
          </>
        )
      );
    },
    groupEmpty: group =>
      group === 'chains' &&
      !anyChains && (
        <div className={styles.chainsEmpty} data-bm-chains-empty>
          {t('tools.bitsmixer.picker.chains.empty')}
        </div>
      ),
  };

  return (
    <>
      <OpsSidebar
        entries={entries}
        groups={groups}
        settings={settings}
        onSetting={setPicker}
        searchAsk={searchAsk}
        onAdd={entry => add(entry)}
        onDrop={(entry, { world }) => {
          // The node's top-left corner a little up and left of the pointer, as it was held
          const size = estimatedSize(entry.node);
          add(entry, {
            x: Math.round(world.x - Math.min(40, size.width / 2)),
            y: Math.round(world.y - 12),
          });
        }}
        arrange={arrangeChains}
        slots={slots}
      />
      {open && menuGroup && menu && (
        <VariablesEntryMenu
          group={menuGroup}
          row={document.querySelector(`[data-picker-entry="${menu.entry.key}"]`)}
          at={menu.at}
          pinned={pinned.includes(menu.entry.key)}
          onPin={() => setPicker('pinned', togglePinned(pinned, menu.entry.key))}
          onClose={() => setMenu(null)}
        />
      )}
      {open && menuChain && menu && (
        <ChainEntryMenu
          chain={menuChain}
          at={menu.at}
          pinned={pinned.includes(menu.entry.key)}
          onPin={() => setPicker('pinned', togglePinned(pinned, menu.entry.key))}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
});
