/**
 * The picker (bitsmixer-nodes.md 4.6, first half): a sidebar of the op categories with a search box
 * on top. Each entry shows its title, its category's colour, and its input and output glyphs. A
 * click adds the node in a free spot of the visible area; a drag places it where it's dropped on
 * the sheet. The inputs (a file) and the monitors are in it too, first, each in a group
 * of its own with its own colour: a monitor is a view, never an input.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuSearch, LuX } from 'react-icons/lu';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import {
  allOps,
  CATEGORY_ORDER,
  opText,
  opTitle,
  parserTitles,
  type OpCategory,
} from '@/bitsmixer/engine/ops';
import { useSheetStore, type NewNode } from '@/bitsmixer/stores/sheet-store';
import { categoryColor } from '@/bitsmixer/features/nodes/node-look';
import { glyphOf } from '@/bitsmixer/features/nodes/op-node';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { estimatedSize, freeSpot } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { searchEntries, type PickerEntry } from './picker-search';
import styles from './picker.module.scss';

interface Entry extends PickerEntry {
  /** A line under the title: how the entry is used (Tree view: after a parser) */
  note?: string;
  /** The note's longer words, in the entry's hover (the note's own when not given) */
  noteHint?: string;
  node: NewNode;
  group: Group;
  color: string;
  inputs: string[];
  outputs: string[];
}

type Group = OpCategory | 'inputs' | 'monitors';

/** A drag must move this far before it's a drag, not a click */
const DRAG_THRESHOLD = 4;

function useEntries(): Entry[] {
  const { t } = useTranslation();
  return useMemo(() => {
    const parsers = parserTitles();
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
        outputs: ['bytes'],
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
        outputs: ['bytes'],
      },
      {
        key: 'monitor.hex',
        title: t('tools.bitsmixer.nodes.hex.title'),
        aliases: ['monitor', 'view', 'dump', 'hexdump'],
        description: t('tools.bitsmixer.nodes.hex.description'),
        node: { kind: 'monitor.hex' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: ['bytes'],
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
        inputs: ['text'],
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
        inputs: ['record'],
        outputs: [],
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
        inputs: spec.inputs.map(p => p.type),
        outputs: spec.outputs.map(p => p.type),
      }));
    return [...sources, ...ops];
  }, [t]);
}

function Glyph({ type }: { type: string }) {
  const glyph = glyphOf(type);
  return <span className={cc([styles.glyph, glyph && styles[glyph]])} />;
}

export function Picker() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const entries = useEntries();
  const [query, setQuery] = useState('');
  const [ghost, setGhost] = useState<{ entry: Entry; x: number; y: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The list scrolls inside the column, with the app's scrollbar shown while it overflows and a
  // fade at its bottom while there's more below (task 120 fix 1)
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
  }, [measure]);

  const found = useMemo(() => searchEntries(entries, query), [entries, query]);
  const groups = useMemo(() => {
    // While searching, the groups come in the order of their best match ("json": Parse first),
    // and each keeps the search's order inside it
    const order: Group[] = query.trim()
      ? [...new Set(found.map(e => e.group))]
      : ['inputs', 'monitors', ...CATEGORY_ORDER];
    return order
      .map(group => ({ group, entries: found.filter(e => e.group === group) }))
      .filter(g => g.entries.length > 0);
  }, [found, query]);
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

  return (
    <aside className={styles.root} aria-label={t('tools.bitsmixer.picker.search')}>
      <div className={styles.search}>
        <LuSearch className={styles.searchIcon} aria-hidden />
        <input
          ref={searchRef}
          className={styles.searchInput}
          value={query}
          placeholder={t('tools.bitsmixer.picker.search')}
          aria-label={t('tools.bitsmixer.picker.search')}
          spellCheck={false}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') setQuery('');
            if (e.key === 'Enter' && found[0]) add(found[0]);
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
      <div className={styles.listWrap} data-bm-picker-list-wrap>
        <div ref={listRef} className={styles.list} role="list" onScroll={measure}>
          <div className={styles.listContent}>
            {groups.length === 0 && (
              <div className={styles.noMatch}>{t('tools.bitsmixer.picker.noMatch', { query })}</div>
            )}
            {groups.map(({ group, entries: list }) => (
              <section key={group} className={styles.group}>
                <h3 className={styles.groupTitle}>
                  {group === 'inputs' || group === 'monitors'
                    ? t(`tools.bitsmixer.picker.groups.${group}`)
                    : t(`tools.bitsmixer.picker.categories.${group}`)}
                </h3>
                {list.map(entry => (
                  <div
                    key={entry.key}
                    role="listitem"
                    className={cc([styles.entry, group === 'monitors' && styles.monitorEntry])}
                    title={[
                      entry.description,
                      entry.noteHint ?? entry.note,
                      t('tools.bitsmixer.picker.addHint'),
                    ]
                      .filter(Boolean)
                      .join('\n')}
                    style={{ '--entry-color': entry.color } as React.CSSProperties}
                    data-picker-entry={entry.key}
                    onMouseDown={e => onEntryDown(e, entry)}
                  >
                    {/* A monitor shows its own icon in place of the colour bar (task 120 fix 2) */}
                    {isMonitorKind(entry.node.kind) ? (
                      <MonitorIcon kind={entry.node.kind} className={styles.monitorIcon} />
                    ) : (
                      <span className={styles.swatch} />
                    )}
                    <span className={styles.titles}>
                      <span className={styles.title}>{entry.title}</span>
                      {entry.note && <span className={styles.note}>{entry.note}</span>}
                    </span>
                    <span className={styles.ports}>
                      {entry.inputs.map((type, i) => (
                        <Glyph key={`i${i}`} type={type} />
                      ))}
                      {(entry.inputs.length > 0 || entry.outputs.length > 0) && (
                        <span className={styles.arrow}>→</span>
                      )}
                      {entry.outputs.map((type, i) => (
                        <Glyph key={`o${i}`} type={type} />
                      ))}
                    </span>
                  </div>
                ))}
              </section>
            ))}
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
