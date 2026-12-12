/**
 * The Tree monitor's pins as its rows make them: which rows are pinned, a row pinned by its button (inside
 * an array, by position or by a key, asked), a pin dropped onto a row, and a list's items.
 */
import { useMemo, useState } from 'react';
import type { useTranslation } from 'react-i18next';
import { enqueueSnackbar } from 'notistack';
import { FORMAT, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import {
  lastIndexedStep,
  xmlKeyChoice,
  xmlKeyPath,
  xmlPinName,
  xmlPinType,
  type XmlPath,
} from '@/bitsmixer/features/tree/xml-path';
import { nodeAt, type TreeRow } from '@/bitsmixer/features/tree/tree-rows';
import { keyChoice } from '@/bitsmixer/features/tree/pin-key';
import {
  lastArrayStep,
  listIndexPath,
  pinName,
  pinPaths,
  typeOfItem,
} from '@/bitsmixer/features/tree/pin-model';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
import { pinNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import type { RecordView } from '@/bitsmixer/features/tree/use-record';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type {
  PinType,
  TreeMonitorNode as TreeMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { complexOnPath, stepsOf } from './tree-steps';

/** The choice a pin inside an array asks for: by position, or by a key */
export interface Ask {
  row: number[];
  /** The pin's name and type */
  name: string;
  type: PinType;
  item: RecordItem;
  position: string;
  byKey: string | null;
  preselect: 'position' | 'key';
  /** Where it opens, under the row, in the body's px */
  y: number;
  loading: boolean;
}

/**
 * The row each pin was made on or dropped onto, while its path is the one it was given there
 * (the tree marks it): kept in memory, never saved
 */
const pinRows = new Map<string, { path: string; row: string; epoch: number }>();

export function useRowPins({
  node,
  record,
  tree,
  xml,
  xmlPath,
  listItem,
  bodyRef,
  t,
}: {
  node: TreeMonitorModel;
  record: RecordView;
  tree: ReturnType<typeof useOpenTree>;
  xml: boolean;
  /** An XML row's XPath (null while its names are read, or none names it) */
  xmlPath: (rowPath: readonly number[] | null) => XmlPath | null;
  /** A list's items' type */
  listItem: string | undefined;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const missingKey = useEngineStore(s =>
    node.pins
      .filter(p => s.results[pinNodeId(node.id, p.id)]?.error?.key.endsWith('.notFound'))
      .map(p => p.id)
      .join(',')
  );
  const missing = node.pins.filter(p => missingKey.split(',').includes(p.id));
  const [pinnedTick, setPinnedTick] = useState(0);
  // A row is pinned when its own path is a pin's, or (a pin by key) it's the row the pin was made
  // on, in the same value
  const pinPathSet = useMemo(() => new Set(node.pins.map(p => p.path)), [node.pins]);
  const isPinned = (rowPath: readonly number[]): boolean => {
    if (xml) {
      const x = xmlPath(rowPath);
      if (x && pinPathSet.has(x.xpath)) return true;
    } else {
      const s = stepsOf(record, tree.root, rowPath);
      if (s && pinPathSet.has(pinPaths(s.steps, null).position)) return true;
    }
    const key = rowPath.join('/');
    return node.pins.some(p => {
      const at = pinRows.get(`${node.id}/${p.id}`);
      return !!at && at.path === p.path && at.row === key && at.epoch === record.epoch;
    });
  };
  void pinnedTick;

  const addPin = (path: string, name: string, type: PinType, rowPath: number[]) => {
    const id = useSheetStore.getState().addPin(node.id, { name, path, type });
    pinRows.set(`${node.id}/${id}`, { path, row: rowPath.join('/'), epoch: record.epoch });
    setPinnedTick(n => n + 1);
    setAsk(null);
  };

  /** Where the ask opens: under the row */
  const askY = (rowPath: readonly number[]) => {
    const body = bodyRef.current;
    const el = body?.querySelector(`[data-bm-tree-path="${rowPath.join('/')}"]`);
    if (!body || !el) return 40;
    const b = body.getBoundingClientRect();
    const zoom = b.width / body.offsetWidth || 1;
    return (el.getBoundingClientRect().bottom - b.top) / zoom;
  };

  // An XML row's pin: its XPath; in a repeated element, by position or by a key
  const onPinXml = (row: TreeRow, item: RecordItem) => {
    const x = xmlPath(row.path);
    if (!x) return;
    const name = xmlPinName(x.steps);
    const type = xmlPinType(item);
    const at = lastIndexedStep(x.steps);
    if (at < 0) {
      addPin(x.xpath, name, type, row.path);
      return;
    }
    const parentNode = tree.root ? nodeAt(tree.root, row.path.slice(0, at)) : null;
    const parentItem = parentNode ? record.item(parentNode.item) : undefined;
    const rowPath = row.path;
    setAsk({
      row: rowPath,
      name,
      type,
      item,
      position: x.xpath,
      byKey: null,
      preselect: 'position',
      y: askY(rowPath),
      loading: !!parentItem,
    });
    if (!parentItem) return;
    void xmlKeyChoice(record, parentItem, x.steps[at]).then(key => {
      const byKey = key ? xmlKeyPath(x.steps, at, key.filter) : null;
      setAsk(a =>
        a && a.row === rowPath
          ? { ...a, byKey, preselect: byKey && key?.unique ? 'key' : 'position', loading: false }
          : a
      );
    });
  };

  const onPin = (row: TreeRow, item: RecordItem) => {
    if (xml) {
      onPinXml(row, item);
      return;
    }
    if (complexOnPath(record, tree.root, row.path)) {
      enqueueSnackbar(t('tools.bitsmixer.nodes.tree.complexKeyPin'));
      return;
    }
    const s = stepsOf(record, tree.root, row.path);
    if (!s) return;
    const at = lastArrayStep(s.steps);
    const position = pinPaths(s.steps, null).position;
    // A Fields record's array: a list of its first item's type
    const firstItem =
      item.format === FORMAT.fields && item.kind === 'array' && item.count > 0
        ? record.item(item.first)
        : undefined;
    const type = typeOfItem(item, firstItem);
    if (at < 0) {
      addPin(position, pinName(s.steps), type, row.path);
      return;
    }
    // Inside an array: by position, or by a key of the array's item (asked)
    const arrayNode = tree.root ? nodeAt(tree.root, row.path.slice(0, at)) : null;
    const arrayItem = arrayNode ? record.item(arrayNode.item) : undefined;
    const y = askY(row.path);
    const rowPath = row.path;
    setAsk({
      row: rowPath,
      name: pinName(s.steps),
      type,
      item,
      position,
      byKey: null,
      preselect: 'position',
      y,
      loading: !!arrayItem,
    });
    if (!arrayItem) return;
    void keyChoice(record, arrayItem, rowPath[at]).then(key => {
      const byKey = key ? pinPaths(s.steps, { at, name: key.name, raw: key.raw }).byKey : null;
      setAsk(a =>
        a && a.row === rowPath
          ? { ...a, byKey, preselect: byKey && key?.unique ? 'key' : 'position', loading: false }
          : a
      );
    });
  };

  const onDropPin = (pin: string, row: TreeRow) => {
    let path: string;
    if (xml) {
      const x = xmlPath(row.path);
      if (!x) return;
      path = x.xpath;
    } else {
      const s = stepsOf(record, tree.root, row.path);
      if (!s) return;
      path = pinPaths(s.steps, null).position;
    }
    useSheetStore.getState().updatePin(node.id, pin, { path });
    pinRows.set(`${node.id}/${pin}`, { path, row: row.path.join('/'), epoch: record.epoch });
    setPinnedTick(n => n + 1);
  };

  // A pin on a list's row: the item at its index, named by it
  const listPinned = useMemo(() => {
    const at = new Set<number>();
    for (const p of node.pins) {
      const i = listIndexOf(p.path);
      if (i !== null) at.add(i);
    }
    return at;
  }, [node.pins]);
  const onPinItem = (index: number) => {
    if (!listItem) return;
    useSheetStore.getState().addPin(node.id, {
      name: t('tools.bitsmixer.list.pinName', { n: index }),
      path: listIndexPath(index),
      type: listItem as PinType,
    });
  };
  return { ask, setAsk, missing, isPinned, addPin, onPin, onDropPin, listPinned, onPinItem };
}
