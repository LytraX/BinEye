/**
 * The picker (bitsmixer-nodes.md 4.6, first half): a sidebar of the op categories with a search box
 * on top. Each entry shows its title, its category's colour, and its input and output glyphs. A
 * click adds the node in a free spot of the visible area; a drag places it where it's dropped on
 * the sheet. The inputs (a file) and the monitors are in it too, first, each in a group
 * of its own with its own colour: a monitor is a view, never an input.
 *
 * The panel: its right edge is a splitter (`ui/controls/splitter`) between
 * `PICKER_WIDTH`'s limits; the canvas toolbar's toggle closes it (it takes no width then) and opens
 * it, and the toolbar's search opens it with the search focused (`surface/panel-toggles.tsx`); each
 * group folds by its title, except while searching, when every group with a match is open. The
 * width, whether it's open and the folded groups are preferences (`bm-settings`), not the
 * document's.
 *
 * Pins: any entry (an op, a source, a view) is pinned by the pin on its row's
 * hover, or P on a focused row; pinned entries are a group at the top, in the order they were
 * pinned, while the search is empty, and keep their pin mark in a search's results. Nothing is
 * pinned by default; the pins are a preference too (`bm-settings`'s `picker.pinned`).
 *
 * Chains (bitsmixer-chains.md 5.1, chain-entries.ts): a built-in chain in its category among the
 * ops; the *Chains* group, after the monitors, with the library's chains and, quietly, "In this
 * document"; its title's `+` is *New chain*, its `⋯` the library's place. A chain entry has the
 * chain mark before its title, its hover (chain-entry-hint.tsx, the checks run as it opens) and its
 * menu (a right-click, or its `⋯`: chain-entry-menu.tsx).
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuEllipsis, LuPin, LuPlus, LuSearch, LuX } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { newChain, useOpenChain } from '@/bitsmixer/stores/open-chain';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { ChainRow } from '@/bitsmixer/features/library/chain-row';
import { openLibraryPlace } from '@/bitsmixer/features/library/library-place';
import { chainsGroup, useChainEntries, withBuiltInChains } from './chain-entries';
import { ChainEntryHint } from './chain-entry-hint';
import { ChainEntryMenu } from './chain-entry-menu';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { Splitter } from '@ui/controls/splitter';
import {
  allOps,
  CATEGORY_ORDER,
  opText,
  opTitle,
  parserTitles,
  type OpCategory,
} from '@/bitsmixer/engine/ops';
import { useSheetStore, type NewNode } from '@/bitsmixer/stores/sheet-store';
import { PICKER_WIDTH, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { usePanelAsks } from '@/bitsmixer/features/surface/panel-toggles';
import { categoryColor } from '@/bitsmixer/features/nodes/node-look';
import { portGlyph } from '../nodes/node-ports';
import {
  checkOutputName,
  diffPortName,
  kindSignature,
  opSignature,
  type SignaturePort,
} from '@/bitsmixer/features/nodes/port-hover';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import { CHECK_FAILURES, CHECK_PASSED } from '@shared/tools/bitsmixer/projection/check';
import { DIFF_A, DIFF_B, DIFF_CHANGES, DIFF_SAME } from '@shared/tools/bitsmixer/projection/sheet';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { freeSpot } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import {
  pickerGroups,
  pinnedEntries,
  searchEntries,
  toggleFolded,
  togglePinned,
  type PickerEntry,
} from './picker-search';
import styles from './picker.module.scss';

export interface Entry extends PickerEntry {
  /** A line under the title: how the entry is used (Tree view: after a parser) */
  note?: string;
  /** The note's longer words, in the entry's hover (the note's own when not given) */
  noteHint?: string;
  node: NewNode;
  /** Shown only while searching (an operation's own entry) */
  searchOnly?: boolean;
  group: Group;
  color: string;
  /** Its signature: the inputs' and outputs' glyphs, each with its hover */
  inputs: SignaturePort[];
  outputs: SignaturePort[];
  /** A chain's entry: the chain as listed (chain-list.ts) */
  chain?: ListedChain;
  /** Listed quietly under "In this document" in the *Chains* group */
  inDocument?: boolean;
}

export type Group = OpCategory | 'inputs' | 'wiring' | 'monitors' | 'chains' | 'pinned';

const GROUP_ORDER: readonly Group[] = ['inputs', 'wiring', 'monitors', 'chains', ...CATEGORY_ORDER];

/** The entries in the order the picker lists them with no search: its groups, each in its order */
export function pickerOrder(entries: readonly Entry[]): Entry[] {
  return pickerGroups<Entry, Group>(entries, '', GROUP_ORDER, []).flatMap(g => g.entries);
}

/** A drag must move this far before it's a drag, not a click */
const DRAG_THRESHOLD = 4;

export function useEntries(): Entry[] {
  const { t } = useTranslation();
  // Inside a chain's definition: its ports are offered, and File isn't (a definition holds none)
  const inDefinition = useOpenChain(s => s.levels.length > 0);
  const openIds = useOpenChain(s => s.levels.map(l => l.chain.id).join(' '));
  const { entries: chains } = useChainEntries();
  return useMemo(() => {
    const parsers = parserTitles();
    const ports: Entry[] = inDefinition
      ? [
          {
            key: 'chainInput',
            title: t('tools.bitsmixer.chainEdit.port.input'),
            aliases: ['port', 'parameter', 'argument', 'chain', 'in'],
            description: t('tools.bitsmixer.chainEdit.port.inputDescription'),
            node: { kind: 'chainInput' },
            group: 'inputs',
            color: chainColor({}),
            inputs: [],
            outputs: [kindSignature('out', 'bytes')],
          },
          {
            key: 'chainOutput',
            title: t('tools.bitsmixer.chainEdit.port.output'),
            aliases: ['port', 'result', 'return', 'chain', 'out'],
            description: t('tools.bitsmixer.chainEdit.port.outputDescription'),
            node: { kind: 'chainOutput' },
            group: 'inputs',
            color: chainColor({}),
            inputs: [kindSignature('in', 'bytes')],
            outputs: [],
          },
        ]
      : [];
    const sources: Entry[] = [
      {
        key: 'file',
        title: t('tools.bitsmixer.nodes.file.title'),
        aliases: ['input', 'open', 'load', 'source'],
        description: t('tools.bitsmixer.nodes.file.description'),
        node: { kind: 'file' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'bytes')],
      },
      {
        key: 'input',
        title: t('tools.bitsmixer.nodes.input.title'),
        aliases: ['bytes', 'text', 'type', 'paste', 'value', 'key', 'iv'],
        description: t('tools.bitsmixer.nodes.input.description'),
        node: { kind: 'input' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'bytes')],
      },
      {
        key: 'input.number',
        title: t('tools.bitsmixer.nodes.numberInput.title'),
        aliases: ['number', 'integer', 'float', 'constant', 'value', 'typed number', 'int'],
        description: t('tools.bitsmixer.nodes.numberInput.description'),
        node: { kind: 'input.number' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'number')],
      },
      {
        key: 'input.list',
        title: t('tools.bitsmixer.nodes.listInput.title'),
        aliases: ['list', 'items', 'array', 'lines', 'values', 'paste list'],
        description: t('tools.bitsmixer.nodes.listInput.description'),
        node: { kind: 'input.list' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'list<text>')],
      },
      {
        // The Reroute: a wire's dot, its own group beside the inputs
        key: 'reroute',
        title: t('tools.bitsmixer.nodes.reroute.title'),
        aliases: ['junction', 'dot', 'bend', 'split wire', 'fan out', 'turn'],
        description: t('tools.bitsmixer.nodes.reroute.description'),
        node: { kind: 'reroute' },
        group: 'wiring',
        color: categoryColor('input'),
        inputs: [kindSignature('in', 'any')],
        outputs: [kindSignature('out', 'any')],
      },
      {
        key: 'monitor.hex',
        title: t('tools.bitsmixer.nodes.hex.title'),
        aliases: ['monitor', 'view', 'dump', 'hexdump'],
        description: t('tools.bitsmixer.nodes.hex.description'),
        node: { kind: 'monitor.hex' },
        group: 'monitors',
        color: categoryColor('monitor'),
        // A view takes any value; its port's shape is what it shows, as on its node
        inputs: [kindSignature('in', 'bytes', ['any'])],
        outputs: [],
      },
      {
        key: 'monitor.text',
        title: t('tools.bitsmixer.nodes.text.title'),
        aliases: ['monitor', 'view', 'text', 'lines', 'cat', 'less', 'decode'],
        description: t('tools.bitsmixer.nodes.text.description'),
        node: { kind: 'monitor.text' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'text', ['any'])],
        outputs: [],
      },
      {
        key: 'monitor.tree',
        title: t('tools.bitsmixer.nodes.tree.title'),
        aliases: ['monitor', 'view', 'tree', 'json', 'record', 'pin', 'select', 'path'],
        description: t('tools.bitsmixer.nodes.tree.description'),
        note: t('tools.bitsmixer.nodes.tree.pickerNote'),
        noteHint: t('tools.bitsmixer.nodes.tree.pickerParsers', {
          count: parsers.length,
          parsers: parsers.join(', '),
        }),
        node: { kind: 'monitor.tree' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'record', ['record', 'list'])],
        outputs: [],
      },
      {
        // The Entropy view
        key: 'monitor.entropy',
        title: t('tools.bitsmixer.nodes.entropy.title'),
        aliases: [
          'entropy',
          'byte frequency',
          'histogram',
          'graph',
          'packed',
          'encrypted',
          'compressed',
          'forensics',
          'malware',
        ],
        description: t('tools.bitsmixer.nodes.entropy.description'),
        node: { kind: 'monitor.entropy' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'bytes')],
        outputs: [],
      },
      {
        // The Image view
        key: 'monitor.image',
        title: t('tools.bitsmixer.nodes.image.title'),
        aliases: [
          'image',
          'picture',
          'png',
          'jpeg',
          'jpg',
          'gif',
          'webp',
          'bmp',
          'ico',
          'icon',
          'svg',
          'qr',
          'preview',
        ],
        description: t('tools.bitsmixer.nodes.image.description'),
        node: { kind: 'monitor.image' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'bytes')],
        outputs: [],
      },
      {
        // The Check monitor
        key: 'monitor.check',
        title: t('tools.bitsmixer.nodes.check.title'),
        aliases: ['check', 'assert', 'validate', 'test', 'verify', 'expect', 'rules', 'passed'],
        description: t('tools.bitsmixer.nodes.check.description'),
        node: { kind: 'monitor.check' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'any')],
        outputs: [
          kindSignature('out', 'bool', ['bool'], checkOutputName(CHECK_PASSED)),
          kindSignature('out', 'number', ['number'], checkOutputName(CHECK_FAILURES)),
        ],
      },
      {
        // The Diff monitor
        key: 'monitor.diff',
        title: t('tools.bitsmixer.nodes.diff.title'),
        aliases: ['diff', 'compare', 'difference', 'changes', 'delta', 'patch', 'same', 'equal'],
        description: t('tools.bitsmixer.nodes.diff.description'),
        node: { kind: 'monitor.diff' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [
          kindSignature('in', 'any', undefined, diffPortName(DIFF_A)),
          kindSignature('in', 'any', undefined, diffPortName(DIFF_B)),
        ],
        outputs: [
          kindSignature('out', 'bool', ['bool'], diffPortName(DIFF_SAME)),
          kindSignature('out', 'number', ['number'], diffPortName(DIFF_CHANGES)),
        ],
      },
      {
        key: 'monitor.report',
        title: t('tools.bitsmixer.nodes.report.title'),
        aliases: ['markdown', 'report', 'document', 'slots', 'html'],
        description: t('tools.bitsmixer.nodes.report.description'),
        node: { kind: 'monitor.report' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [],
        outputs: [kindSignature('out', 'text', ['text'], 'html')],
      },
    ];
    const ops: Entry[] = allOps()
      .filter(spec => !spec.internal)
      .map(spec => ({
        key: spec.id,
        title: opTitle(spec.id),
        aliases: spec.aliases ?? [],
        description: opText(spec.id, 'description'),
        node: { kind: 'op', op: spec.id },
        group: spec.category,
        color: categoryColor(spec.category),
        ...opSignature(spec),
      }));
    ops.push({
      key: 'tree',
      title: t('tools.bitsmixer.nodes.treeBuilder.title'),
      aliases: ['json', 'record', 'object', 'array', 'build record', 'compose'],
      description: t('tools.bitsmixer.nodes.treeBuilder.description'),
      node: { kind: 'tree' },
      group: 'record',
      color: categoryColor('record'),
      inputs: [],
      outputs: [kindSignature('out', 'record')],
    });
    // An op whose operation is a choice (the Math ops, Reduce): an entry per operation,
    // found by its own names ("add", "xor", "shl") and shown while searching; picking one adds the
    // op set to it
    const picks: Entry[] = allOps()
      .filter(spec => !spec.internal)
      .flatMap(spec =>
        spec.params
          .filter(p => p.picks)
          .flatMap(p =>
            Object.entries(p.picks ?? {}).map(([value, names]) => ({
              key: `${spec.id}#${value}`,
              title: t('tools.bitsmixer.picker.pick', {
                operation: opText(spec.id, `params.${p.id}.values.${value}`),
                op: opTitle(spec.id),
              }),
              aliases: names,
              description: opText(spec.id, `params.${p.id}.tooltip`),
              node: { kind: 'op' as const, op: spec.id, params: { [p.id]: value } },
              group: spec.category,
              color: categoryColor(spec.category),
              ...opSignature(spec),
              searchOnly: true,
            }))
          )
      );
    const shown = inDefinition ? sources.filter(e => e.node.kind !== 'file') : sources;
    const monitors = inDefinition
      ? picks
      : [
          ...picks,
          {
            key: 'monitor.save',
            title: t('tools.bitsmixer.nodes.save.title'),
            description: t('tools.bitsmixer.nodes.save.description'),
            aliases: ['save', 'write', 'file', 'export'],
            node: { kind: 'monitor.save' },
            group: 'monitors',
            color: categoryColor('monitor'),
            inputs: [kindSignature('in', 'bytes')],
            outputs: [],
          } satisfies Entry,
        ];
    // A chain open here, or one holding it, can't go inside it: not offered while it's open
    const open = new Set(openIds.split(' ').filter(Boolean));
    const listed = chains.filter(
      e => !!e.chain && !open.has(e.chain.id) && !e.chain.uses.some(u => open.has(u.id))
    );
    const builtIn = listed.filter(e => e.group !== 'chains');
    const own = chainsGroup(listed.filter(e => e.group === 'chains'));
    return [...shown, ...ports, ...own, ...withBuiltInChains(ops, builtIn), ...monitors];
  }, [t, inDefinition, chains, openIds]);
}

/**
 * One glyph of an entry's signature: the canvas's port component at the picker's size,
 * in its side's colour, always at full strength (an entry has no wires), with its hover in the
 * port's own words
 */
export function Glyph({ port }: { port: SignaturePort }) {
  const { glyph, stacked } = portGlyph(port.type, port.wholeList, port.items);
  return (
    <span
      className={cc([styles.glyph, stacked && styles.glyphList])}
      title={port.hover}
      data-picker-glyph={port.side}
    >
      <PortShape
        type={port.side === 'in' ? 'receiver' : 'transmitter'}
        glyph={glyph}
        stacked={stacked}
        radius={GLYPH_RADIUS}
        ring={1}
      />
    </span>
  );
}

/** The glyphs' radius: 8 px across, beside the entry's 13 px text */
const GLYPH_RADIUS = 4;

export function Picker() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const entries = useEntries();
  const { rows: chainRows } = useChainEntries();
  const anyChains = chainRows.some(r => r.place !== 'category');
  const panelId = useId();
  const { width, open, folded, pinned } = useBmSettings(s => s.picker);
  const setPicker = useBmSettings(s => s.setPickerSetting);
  // The toolbar's search: each ask focuses the search box once the panel is open
  const searchAsk = usePanelAsks(s => s.search);
  const searchDone = useRef(searchAsk);
  const [query, setQuery] = useState('');
  const [ghost, setGhost] = useState<{ entry: Entry; x: number; y: number } | null>(null);
  // A chain entry's menu: the entry, and where it opens (its `⋯`, or the right-click's point)
  const [menu, setMenu] = useState<{
    entry: Entry;
    at: HTMLElement | { x: number; y: number };
  } | null>(null);
  // The entry whose menu the keys opened: Chrome follows the context menu key with a
  // `contextmenu` event at the row's middle, which mustn't move the menu off the row. A pointer
  // press clears it, so a right-click is never taken for one
  const keyMenu = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The list scrolls inside the column, with the app's scrollbar shown while it overflows and a
  // fade at its bottom while there's more below
  const listRef = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure, open]);
  useEffect(() => {
    if (open && searchAsk !== searchDone.current) {
      searchDone.current = searchAsk;
      searchRef.current?.focus();
    }
  }, [open, searchAsk]);

  const searching = query.trim().length > 0;
  const found = useMemo(() => searchEntries(entries, query), [entries, query]);
  // While searching, the groups come in the order of their best match ("json": Parse first),
  // each keeps the search's order inside it, and all are open; the folding comes back after
  const groups = useMemo(() => {
    const list = pickerGroups<Entry, Group>(entries, query, GROUP_ORDER, folded);
    const at = list.findIndex(g => g.group === 'chains');
    if (at >= 0 && searching) {
      // The library's first, then the document's own under their line, each in the search's order
      const found = list[at].entries;
      list[at] = {
        ...list[at],
        entries: [...found.filter(e => !e.inDocument), ...found.filter(e => e.inDocument)],
      };
    } else if (at < 0) {
      // The Chains group stays, its + and ⋯ on its title, though it lists nothing: in its place
      // without a search, after the matches with one
      const next = list.findIndex(
        g => GROUP_ORDER.indexOf(g.group) > GROUP_ORDER.indexOf('chains')
      );
      list.splice(searching || next < 0 ? list.length : next, 0, {
        group: 'chains',
        entries: [],
        open: searching || !folded.includes('chains'),
      });
    }
    // The pinned entries on top while the search is empty
    const pins = searching ? [] : pinnedEntries(entries, pinned);
    return pins.length > 0
      ? [{ group: 'pinned' as Group, entries: pins, open: !folded.includes('pinned') }, ...list]
      : list;
  }, [entries, query, folded, pinned, searching]);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  // The open menu's chain as listed now, so its items follow a change of the library or the
  // document while it's open; a chain that isn't listed closes it
  const menuChain = menu ? entries.find(e => e.key === menu.entry.key)?.chain : undefined;
  useEffect(() => {
    if (menu && !menuChain) setMenu(null);
  }, [menu, menuChain]);
  const togglePin = (key: string) => setPicker('pinned', togglePinned(pinned, key));
  // A new search changes the list's height
  useEffect(measure, [groups, measure]);

  const add = (entry: Entry, at?: { x: number; y: number }) => {
    const store = useSheetStore.getState();
    const position = at ?? freeSpot(engine, store.nodes, entry.node);
    store.addNode(entry.node, position);
  };

  // A press on an entry: a click adds it in a free spot, a drag places it on the sheet
  const onEntryDown = (e: React.MouseEvent, entry: Entry) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end(ev);
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > DRAG_THRESHOLD) {
        dragging = true;
      }
      if (dragging) setGhost({ entry, x: ev.clientX, y: ev.clientY });
    };
    const end = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      setGhost(null);
      if (!dragging) {
        add(entry);
        return;
      }
      const target = document.elementFromPoint(ev.clientX, ev.clientY);
      const container = engine.getContainer();
      if (container && target && container.contains(target)) {
        // The node's top-left corner a little up and left of the pointer, as it was held
        const p = engine.screenToWorld(ev.clientX, ev.clientY);
        const size = estimatedSize(entry.node);
        add(entry, { x: Math.round(p.x - Math.min(40, size.width / 2)), y: Math.round(p.y - 12) });
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
  };

  // Up and Down move through the titles and the entries shown; Up from the first goes back to the
  // search box
  const navItems = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-picker-nav]') ?? []);
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = navItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp') {
      if (i === 0) searchRef.current?.focus();
      else items[i - 1].focus();
    } else if (i < items.length - 1) {
      items[i + 1].focus();
    }
  };

  if (!open) return null;

  return (
    <aside
      id={panelId}
      className={styles.root}
      style={{ width }}
      aria-label={t('tools.bitsmixer.picker.search')}
    >
      <div className={styles.search}>
        <div className={styles.searchBox}>
          <LuSearch className={styles.searchIcon} aria-hidden />
          <input
            ref={searchRef}
            className={cc([styles.searchInput, query && styles.withClear])}
            value={query}
            placeholder={t('tools.bitsmixer.picker.search')}
            aria-label={t('tools.bitsmixer.picker.search')}
            spellCheck={false}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && found[0]) add(found[0]);
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                navItems()[0]?.focus();
              }
            }}
          />
          {query && (
            <button
              type="button"
              className={styles.clear}
              aria-label={t('tools.bitsmixer.picker.clear')}
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
            >
              <LuX />
            </button>
          )}
        </div>
      </div>
      <div className={styles.listWrap} data-bm-picker-list-wrap>
        <div
          ref={listRef}
          className={styles.list}
          role="list"
          onScroll={measure}
          onKeyDown={onListKeyDown}
        >
          <div className={styles.listContent}>
            {groups.every(g => g.entries.length === 0) && searching && (
              <div className={styles.noMatch}>{t('tools.bitsmixer.picker.noMatch', { query })}</div>
            )}
            {groups.map(({ group, entries: list, open: groupOpen }) => {
              const isOps =
                group !== 'inputs' &&
                group !== 'wiring' &&
                group !== 'monitors' &&
                group !== 'chains' &&
                group !== 'pinned';
              const isChains = group === 'chains';
              const chainTools = isChains && (
                <>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={t('tools.bitsmixer.chainEdit.newChain')}
                    data-bm-new-chain
                    onClick={() => newChain()}
                  >
                    <LuPlus aria-hidden />
                    <HoverHint
                      hint={() => t('tools.bitsmixer.chainEdit.newChainHint')}
                      placement="top"
                    />
                  </button>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={t('tools.bitsmixer.picker.chains.library')}
                    data-bm-library-open
                    onClick={() => openLibraryPlace()}
                  >
                    <LuEllipsis aria-hidden />
                    <HoverHint
                      hint={() => t('tools.bitsmixer.picker.chains.library')}
                      placement="top"
                    />
                  </button>
                </>
              );
              // The first of the document's own chains: "In this document" goes before it
              const firstOwn = isChains ? list.find(e => e.inDocument) : undefined;
              const name = isOps
                ? t(`tools.bitsmixer.picker.categories.${group}`)
                : t(`tools.bitsmixer.picker.groups.${group}`);
              // What the category's ops are, on the heading's hover
              const hint = isOps ? t(`tools.bitsmixer.picker.categoryHints.${group}`) : undefined;
              return (
                <section key={group} className={styles.group} data-picker-group={group}>
                  {searching ? (
                    <h3
                      className={cc([styles.groupTitle, isChains && styles.groupTitleTools])}
                      title={hint}
                    >
                      {isChains ? <span className={styles.groupName}>{name}</span> : name}
                      {chainTools}
                    </h3>
                  ) : (
                    // The title is the group's toggle; folded, it shows its count
                    <h3
                      className={cc([
                        styles.groupTitle,
                        styles.groupTitleToggle,
                        isChains && styles.groupTitleTools,
                      ])}
                    >
                      <button
                        type="button"
                        className={styles.groupToggle}
                        aria-expanded={groupOpen}
                        title={[
                          hint,
                          t(
                            groupOpen
                              ? 'tools.bitsmixer.picker.fold'
                              : 'tools.bitsmixer.picker.unfold'
                          ),
                        ]
                          .filter(Boolean)
                          .join('\n')}
                        data-picker-nav
                        data-picker-toggle={group}
                        onClick={() => setPicker('folded', toggleFolded(folded, group))}
                      >
                        <span className={styles.groupName}>{name}</span>
                        {!groupOpen && (
                          <span
                            className={styles.groupCount}
                            aria-label={t('tools.bitsmixer.picker.count', { count: list.length })}
                          >
                            {list.length}
                          </span>
                        )}
                        <LuChevronDown
                          className={cc([styles.chevron, !groupOpen && styles.chevronFolded])}
                          aria-hidden
                        />
                      </button>
                      {chainTools}
                    </h3>
                  )}
                  {isChains && groupOpen && !searching && list.length === 0 && !anyChains && (
                    <div className={styles.chainsEmpty} data-bm-chains-empty>
                      {t('tools.bitsmixer.picker.chains.empty')}
                    </div>
                  )}
                  {groupOpen &&
                    list.map(entry => {
                      const isPinned = pinnedSet.has(entry.key);
                      const chain = entry.chain;
                      return (
                        <React.Fragment key={entry.key}>
                          {entry === firstOwn && (
                            <div className={styles.subgroup} data-picker-subgroup="document">
                              {t('tools.bitsmixer.picker.chains.inDocument')}
                            </div>
                          )}
                          <div
                            role="listitem"
                            tabIndex={-1}
                            className={cc([
                              styles.entry,
                              isMonitorKind(entry.node.kind) && styles.monitorEntry,
                              chain && styles.chainEntry,
                            ])}
                            title={
                              chain
                                ? undefined
                                : [
                                    entry.description,
                                    entry.noteHint ?? entry.note,
                                    t('tools.bitsmixer.picker.addHint'),
                                    t(
                                      isPinned
                                        ? 'tools.bitsmixer.picker.unpinHint'
                                        : 'tools.bitsmixer.picker.pinHint'
                                    ),
                                  ]
                                    .filter(Boolean)
                                    .join('\n')
                            }
                            style={{ '--entry-color': entry.color } as React.CSSProperties}
                            data-picker-entry={entry.key}
                            data-picker-pinned={isPinned || undefined}
                            data-picker-nav
                            onMouseDown={e => onEntryDown(e, entry)}
                            onPointerDown={() => {
                              keyMenu.current = null;
                            }}
                            onContextMenu={
                              chain
                                ? e => {
                                    e.preventDefault();
                                    if (keyMenu.current === entry.key) {
                                      keyMenu.current = null;
                                      return;
                                    }
                                    setMenu({ entry, at: { x: e.clientX, y: e.clientY } });
                                  }
                                : undefined
                            }
                            onKeyDown={e => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                add(entry);
                              }
                              // A chain's menu: the context menu key, or Shift+F10
                              if (
                                chain &&
                                (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))
                              ) {
                                e.preventDefault();
                                keyMenu.current = entry.key;
                                setMenu({ entry, at: e.currentTarget });
                              }
                              // P pins or unpins the focused entry
                              if (
                                (e.key === 'p' || e.key === 'P') &&
                                !e.ctrlKey &&
                                !e.metaKey &&
                                !e.altKey
                              ) {
                                e.preventDefault();
                                togglePin(entry.key);
                              }
                            }}
                          >
                            {/* A monitor shows its own icon in place of the colour bar */}
                            {isMonitorKind(entry.node.kind) ? (
                              <MonitorIcon kind={entry.node.kind} className={styles.monitorIcon} />
                            ) : (
                              <span className={styles.swatch} />
                            )}
                            {chain ? (
                              <ChainRow
                                card={{ ...chain.version.card, name: entry.title }}
                                bar={false}
                                note={entry.note}
                              />
                            ) : (
                              <span className={styles.titles}>
                                <span className={styles.title}>{entry.title}</span>
                                {entry.note && <span className={styles.note}>{entry.note}</span>}
                              </span>
                            )}
                            <span className={styles.ports}>
                              {entry.inputs.map((port, i) => (
                                <Glyph key={`i${i}`} port={port} />
                              ))}
                              {(entry.inputs.length > 0 || entry.outputs.length > 0) && (
                                <span className={styles.arrow}>→</span>
                              )}
                              {entry.outputs.map((port, i) => (
                                <Glyph key={`o${i}`} port={port} />
                              ))}
                            </span>
                            {chain ? (
                              <button
                                type="button"
                                tabIndex={-1}
                                className={cc([
                                  styles.rowAction,
                                  styles.entryMenu,
                                  isPinned && styles.entryMenuPinned,
                                ])}
                                aria-label={t('tools.bitsmixer.picker.chains.menu')}
                                aria-expanded={menu?.entry.key === entry.key}
                                data-picker-menu={entry.key}
                                onMouseDown={e => e.stopPropagation()}
                                onClick={e => {
                                  e.stopPropagation();
                                  setMenu({ entry, at: e.currentTarget });
                                }}
                              >
                                <LuEllipsis className={styles.entryMenuIcon} aria-hidden />
                                {isPinned && <LuPin className={styles.entryPinIcon} aria-hidden />}
                              </button>
                            ) : (
                              <button
                                type="button"
                                tabIndex={-1}
                                className={cc([
                                  styles.rowAction,
                                  styles.pin,
                                  isPinned && styles.pinOn,
                                ])}
                                aria-pressed={isPinned}
                                aria-label={t(
                                  isPinned
                                    ? 'tools.bitsmixer.picker.unpin'
                                    : 'tools.bitsmixer.picker.pin'
                                )}
                                title={t(
                                  isPinned
                                    ? 'tools.bitsmixer.picker.unpin'
                                    : 'tools.bitsmixer.picker.pin'
                                )}
                                data-picker-pin={entry.key}
                                onMouseDown={e => e.stopPropagation()}
                                onClick={e => {
                                  e.stopPropagation();
                                  togglePin(entry.key);
                                }}
                              >
                                <LuPin aria-hidden />
                              </button>
                            )}
                            {chain && (
                              <ChainEntryHint
                                chain={chain}
                                hidden={menu?.entry.key === entry.key}
                              />
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                </section>
              );
            })}
          </div>
        </div>
        {moreBelow && <div className={styles.fade} data-bm-picker-fade aria-hidden />}
        <FlexyScrollbar
          contentRef={listRef}
          orientation="vertical"
          size={6}
          visibleOnHover={false}
          backgroundColor="transparent"
        />
      </div>
      <Splitter
        value={width}
        min={PICKER_WIDTH.min}
        max={PICKER_WIDTH.max}
        defaultValue={PICKER_WIDTH.default}
        label={t('tools.bitsmixer.picker.resize')}
        title={t('tools.bitsmixer.picker.resizeHint')}
        controls={panelId}
        onChange={value => setPicker('width', value)}
      />
      {menuChain && menu && (
        <ChainEntryMenu
          chain={menuChain}
          at={menu.at}
          pinned={pinnedSet.has(menu.entry.key)}
          onPin={() => togglePin(menu.entry.key)}
          onClose={() => setMenu(null)}
        />
      )}
      {ghost && (
        <div
          className={styles.ghost}
          style={
            {
              left: ghost.x + 8,
              top: ghost.y + 8,
              '--entry-color': ghost.entry.color,
            } as React.CSSProperties
          }
        >
          {isMonitorKind(ghost.entry.node.kind) ? (
            <MonitorIcon kind={ghost.entry.node.kind} className={styles.monitorIcon} />
          ) : (
            <span className={styles.swatch} />
          )}
          {ghost.entry.title}
        </div>
      )}
    </aside>
  );
}
