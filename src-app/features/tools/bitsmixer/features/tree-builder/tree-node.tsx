import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsisVertical, LuListTree } from 'react-icons/lu';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import type { TreeNode as TreeModel } from '@shared/tools/bitsmixer/projection/sheet';
import {
  TREE_ROWS_OP,
  TREE_ROWS_MAX,
  TREE_SLOTS_MAX,
  treeChildren,
  treeContainer,
  treeOutline,
  treePorts,
  treeRowPorts,
  treeSockets,
  type TreeRowPosition,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import {
  ROW_STACK_LIMIT,
  viewportStackAnchor,
  useRowAnchors,
  visibleRowAnchors,
} from '@features/node-canvas/geometry/row-anchors';
import { useRowDrag, type RowDragBox } from '@features/node-canvas/geometry/use-row-drag';
import { ContextMenu } from '@ui/menu';
import { PasteField } from '@ui/controls/paste-field/paste-field';
import { errorText } from '@/bitsmixer/engine/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { TREE_NODE_MIN_SIZE } from '@/bitsmixer/stores/node-sizes';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { outlineRow, useRequestedRow, useRowSelection } from '@/bitsmixer/stores/row-selection';
import { sayRefused } from '@/bitsmixer/stores/chain-actions';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  editTreeRows,
  treeAddProblem,
  treeRemovedWires,
  treeEditProblem,
  type TreeEdit,
} from '@/bitsmixer/stores/tree-edits';
import { BmNodeFrame, type BmNodeProps } from '../nodes/bm-node-frame';
import { categoryColor } from '../nodes/node-look';
import { nodePoint, portDescription, useNodePortWiring } from '../nodes/node-ports';
import { ResultStrip } from '../nodes/result-strip';
import { useCornerResize } from '../nodes/use-corner-resize';
import nodeStyles from '../nodes/bm-node.module.scss';
import { layOutJson } from './json-layout';
import { TREE_INDENT, TREE_ROW_ATTRIBUTE, TREE_WORDS, TreeRowView } from './tree-row';
import styles from './tree-node.module.scss';

const K = TREE_WORDS;
const OUT = 'out';
const VIEWPORT = 'viewport';
const FIXED = [OUT, VIEWPORT];

export function treeErrorRows(outline: readonly TreeRowPosition[], error?: BmErrorInfo) {
  if (!error) return [];
  const { row, rowRef, a, aRef, b, bRef } = error.values;
  const found = new Map<string, { id: string; path: string }>();
  for (const [ref, location] of [
    [rowRef, row],
    [aRef, a],
    [bRef, b],
  ]) {
    const position = ref
      ? outline[Number(ref) - 1]
      : outline.find(entry => entry.path === location);
    if (position)
      found.set(position.row.id, { id: position.row.id, path: location || position.location });
  }
  return [...found.values()];
}

function treePortRowName(position: TreeRowPosition | undefined) {
  if (!position) return '';
  const key = position.row.name;
  return key ? '`' + key + '`' : position.location;
}

function TreeNodeComponent(props: BmNodeProps<TreeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const readOnly = useOpenChain(shownReadOnly);
  const canvas = useNodeCanvasEngine();
  const listRef = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ row: string; request: number } | null>(null);
  useEffect(() => {
    if (editing) setEditing(null);
  }, [editing]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [paste, setPaste] = useState<HTMLElement | null>(null);
  const draggingWire = useSheetStore(
    s => s.connectionState?.type === 'transmitter' && s.connectionState.nodeId !== node.id
  );
  const outline = useMemo(() => treeOutline(node.rows), [node.rows]);
  const children = useMemo(() => treeChildren(node.rows), [node.rows]);
  const byId = useMemo(() => new Map(outline.map(entry => [entry.row.id, entry])), [outline]);
  const visibleRows = useMemo(
    () =>
      visibleRowAnchors(
        outline.map(({ row }) => row),
        folded
      ),
    [folded, outline]
  );
  const visible = outline.filter(({ row }) => visibleRows.get(row.id) === row.id);
  const sockets = useMemo(() => treeSockets(outline), [outline]);
  const { wired, types } = useNodePortWiring(node.id);
  const { anchors, positions, stacks, edgeStacks, measure } = useRowAnchors(
    visibleRows,
    sockets,
    wired,
    FIXED,
    VIEWPORT
  );
  const definitions = useMemo(
    () => [
      ...sockets.map(port => ({
        ...nodePoint(
          port.id,
          'receiver',
          0.1,
          port.role === 'name' ? 'bytes' : 'any',
          types.ins.get(port.id),
          portDescription(
            t(port.role === 'name' ? K + '.keyPort' : K + '.valuePort', {
              name: treePortRowName(byId.get(port.row)),
            })
          )
        ),
        ...positions.get(port.id),
        showHoverHint: true,
      })),
      nodePoint(OUT, 'transmitter', 0.9, 'record', undefined, portDescription(t(`${K}.record`))),
    ],
    [byId, sockets, positions, t, types]
  );
  const error = useEngineStore(s => {
    const status = s.status[node.id];
    const error = status?.state === 'error' ? status.error : s.results[node.id]?.error;
    return error?.node && error.node !== node.id ? undefined : error;
  });
  const affected = treeErrorRows(outline, error);
  const errorRows = new Set(affected.map(({ id }) => visibleRows.get(id)));
  const problem = error ? errorText(error) : undefined;
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    TREE_NODE_MIN_SIZE
  );

  const reveal = useCallback(
    (id: string) => {
      if (!byId.has(id)) return;
      setSelected(id);
      setFolded(previous => {
        const next = new Set(previous);
        for (
          let ancestor = byId.get(id)?.parent;
          ancestor;
          ancestor = byId.get(ancestor.id)?.parent
        )
          next.delete(ancestor.id);
        return next.size === previous.size ? previous : next;
      });
    },
    [byId]
  );
  useRequestedRow(node.id, listRef, TREE_ROW_ATTRIBUTE, reveal);

  const edit = (change: TreeEdit) => {
    const problem = treeEditProblem(node.rows, change);
    if (problem) {
      sayRefused(t(K + '.' + problem.key, 'values' in problem ? problem.values : undefined));
      return false;
    }
    const result = useSheetStore.getState().editTree(node.id, change);
    if (result?.selected) {
      useRowSelection.getState().selectRow(node.id, result.selected);
    }
    return !!result;
  };
  const drag = useRowDrag(
    listRef,
    TREE_ROW_ATTRIBUTE,
    (row, boxes, point) => {
      const drop = treeDrop(row, boxes, point, byId, children);
      if (!drop) return null;
      const edit = { action: 'moveTreeRow', row, ...drop.target } as const;
      if (treeEditProblem(node.rows, edit)) return { ...drop, refused: true };
      const next = editTreeRows(node.rows, edit);
      if (!next) return null;
      const kept = new Set(treePorts(next.rows).map(p => p.id));
      if ([...wired.keys()].some(port => !kept.has(port))) return null;
      return drop;
    },
    (row, target) => edit({ action: 'moveTreeRow', row, ...target })
  );

  const onKey = (event: KeyboardEvent, capture: boolean) => {
    if (
      capture !== event.altKey ||
      (event.target as HTMLElement).closest('textarea, input, [role="listbox"]')
    )
      return;
    const key = event.key;
    if (!capture && (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) && selected) {
      const button = outlineRow(
        listRef.current,
        TREE_ROW_ATTRIBUTE,
        selected
      )?.querySelector<HTMLButtonElement>('[data-bm-tree-row-menu]');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      button.focus();
      button.click();
      return;
    }
    if (capture && key === 'ArrowRight' && selected && !readOnly) {
      const current = byId.get(selected);
      const siblings = current?.parent && children.get(current.parent.id);
      const target = current && siblings?.[current.index - 1];
      if (!target || !treeContainer(target.kind)) return;
      event.preventDefault();
      event.stopPropagation();
      edit({
        action: 'moveTreeRow',
        row: selected,
        parent: target.id,
        index: children.get(target.id)?.length ?? 0,
      });
      return;
    }
    if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Enter') return;
    if (key === 'Enter' && (capture || event.target !== listRef.current)) return;
    event.preventDefault();
    event.stopPropagation();
    const at = visible.findIndex(entry => entry.row.id === selected);
    const current = visible[at];
    if (key === 'Enter') {
      if (current && !readOnly) setEditing({ row: current.row.id, request: ++sequence.current });
      return;
    }
    const by = key === 'ArrowDown' ? 1 : -1;
    if (capture) {
      if (current?.parent && !readOnly)
        edit({
          action: 'moveTreeRow',
          row: current.row.id,
          parent: current.parent.id,
          index: current.index + by,
        });
      return;
    }
    const next = visible[at < 0 ? 0 : Math.max(0, Math.min(visible.length - 1, at + by))];
    setSelected(next.row.id);
    outlineRow(listRef.current, TREE_ROW_ATTRIBUTE, next.row.id)?.scrollIntoView?.({
      block: 'nearest',
    });
  };

  const toggleFold = (id: string) => {
    const next = new Set(folded);
    if (!next.delete(id)) next.add(id);
    setFolded(next);
    setSelected(id);
  };
  const whyAdd = (id?: string) => {
    const row = id ? byId.get(id) : undefined;
    const why = row && treeAddProblem(row, node.rows.length);
    return why ? t(`${K}.limits.${why}`) : undefined;
  };
  const sizes = useMemo(() => {
    const counts = new Map<string, { rows: number; ports: number }>();
    for (let i = outline.length - 1; i >= 0; i--) {
      const { row, parent } = outline[i];
      const total = { rows: 1, ports: treeRowPorts(row, parent).length };
      for (const child of children.get(row.id) ?? []) {
        const size = counts.get(child.id);
        if (!size) continue;
        total.rows += size.rows;
        total.ports += size.ports;
      }
      counts.set(row.id, total);
    }
    return counts;
  }, [children, outline]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const elements = list.querySelectorAll<HTMLElement>('[data-tree-key-width]');
    const measureKeys = () => {
      const widest = Math.max(50, ...Array.from(elements, el => el.offsetWidth));
      list.style.setProperty('--tree-key-width', widest + 'px');
    };
    measureKeys();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureKeys);
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [visibleRows]);
  const removedWires = treeRemovedWires.get(node.rows);

  return (
    <BmNodeFrame
      {...props}
      title={t(`${K}.title`)}
      accent={categoryColor('parse')}
      icon={<LuListTree aria-hidden size={13} />}
      width={corner.width}
      anchorRefs={anchors}
      connectionDefinitions={definitions}
      statusRows={affected.map(({ id, path }) => ({
        id,
        label: t(K + '.showErrorRow', { path }),
      }))}
      actions={{
        left: readOnly
          ? []
          : [
              {
                id: 'more',
                icon: <LuEllipsisVertical />,
                hint: t('tools.bitsmixer.nodes.header.more'),
                menuExpanded: !!menu || !!paste,
                onClick: event => {
                  setPaste(null);
                  setMenu(menu ? null : event.currentTarget);
                },
              },
            ],
      }}
    >
      <div className={styles.body} style={{ height: corner.height }} data-bm-tree-node={node.id}>
        <div className={styles.rowFrame}>
          <div
            ref={el => {
              listRef.current = el;
              const viewport = anchors.get(VIEWPORT);
              if (viewport) viewport.current = el;
            }}
            className={styles.rows}
            data-bm-tree-rows
            data-wire-drop-active={draggingWire && !readOnly ? '' : undefined}
            tabIndex={0}
            onKeyDownCapture={e => onKey(e, true)}
            onKeyDown={e => onKey(e, false)}
            onScroll={() => {
              measure();
              canvas.measureNode(node.id);
            }}
            onWheel={e => {
              if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
            }}
            onMouseDown={e => {
              if (!props.spacePressed) e.stopPropagation();
            }}
          >
            {visible.map(position => {
              const { row, parent } = position;
              const size = sizes.get(row.id);
              if (!size) return null;
              const duplicateReason =
                (sizes.get(node.rows[0].id)?.ports ?? 0) + size.ports > TREE_SLOTS_MAX
                  ? 'slots'
                  : node.rows.length + size.rows > TREE_ROWS_MAX
                    ? 'rows'
                    : parent?.perItem
                      ? 'templateChild'
                      : undefined;
              return (
                <TreeRowView
                  key={row.id}
                  position={position}
                  anchors={anchors}
                  folded={folded.has(row.id)}
                  selected={row.id === selected}
                  dragging={drag.state?.row === row.id}
                  readOnly={readOnly}
                  childCount={children.get(row.id)?.length ?? 0}
                  siblingCount={parent ? (children.get(parent.id)?.length ?? 0) : 1}
                  nodeId={node.id}
                  gathered={stacks.get(row.id)?.overflow ?? 0}
                  stacked={stacks.get(row.id)?.visible ?? 0}
                  types={types.ins}
                  problem={errorRows.has(row.id) ? problem : undefined}
                  addChildProblem={whyAdd(row.id)}
                  addSiblingProblem={whyAdd(parent?.id)}
                  duplicateProblem={
                    duplicateReason ? t(K + '.limits.' + duplicateReason) : undefined
                  }
                  editRequest={editing?.row === row.id ? editing.request : undefined}
                  edit={edit}
                  select={focus => {
                    setSelected(row.id);
                    if (focus) listRef.current?.focus({ preventScroll: true });
                  }}
                  toggleFold={() => toggleFold(row.id)}
                  onGrip={event => {
                    if (props.spacePressed) return;
                    listRef.current?.focus({ preventScroll: true });
                    drag.start(row.id, event);
                  }}
                />
              );
            })}
            {drag.state?.lineY != null && (
              <div
                className={styles.dropLine}
                style={{ top: drag.state.lineY, left: (drag.state.indent ?? 0) * TREE_INDENT }}
                data-bm-tree-drop
              />
            )}
          </div>
          {(['top', 'bottom'] as const).map(edge => {
            const count = edgeStacks[edge];
            return (
              <div key={edge} className={styles.edgeStack} data-tree-edge={edge}>
                {Array.from({ length: Math.min(count, ROW_STACK_LIMIT) }, (_, index) => (
                  <span key={index} ref={anchors.get(viewportStackAnchor(edge, index))} />
                ))}
                {count > ROW_STACK_LIMIT && (
                  <span
                    className={styles.gathered}
                    data-bm-tree-edge-count={count - ROW_STACK_LIMIT}
                  >
                    +{count - ROW_STACK_LIMIT}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {removedWires && (
          <div className={styles.wireNotice} role="status">
            {t(`${K}.wiresRemoved`, { count: removedWires })}
          </div>
        )}
        <ResultStrip
          ref={anchors.get(OUT) as Ref<HTMLDivElement>}
          nodeId={node.id}
          opId={TREE_ROWS_OP}
          type="record"
        />
        <span
          className={nodeStyles.resize}
          title={t(`${K}.resize`)}
          onMouseDown={corner.onResizeDown}
        />
      </div>
      {menu && (
        <ContextMenu anchorEl={menu} open onClose={() => setMenu(null)}>
          <ContextMenu.Item label={t(`${K}.paste.title`)} onAction={() => setPaste(menu)} />
        </ContextMenu>
      )}
      {paste && (
        <ContextMenu anchorEl={paste} open onClose={() => setPaste(null)}>
          <ContextMenu.Surface flush>
            <PasteField
              label={t(`${K}.paste.title`)}
              placeholder={t(`${K}.paste.placeholder`)}
              applyLabel={t(`${K}.paste.apply`)}
              busyLabel={t(`${K}.paste.busy`)}
              cancelLabel={t(`${K}.paste.cancel`)}
              warning={wired.size ? t(`${K}.paste.wires`) : undefined}
              onDismiss={() => {
                paste.focus();
                setPaste(null);
              }}
              onApply={async (text, signal) => {
                const rows = await layOutJson(text, signal);
                signal.throwIfAborted();
                if (!edit({ action: 'layOutTree', rows })) throw new Error(t(`${K}.paste.refused`));
                setFolded(new Set());
                setSelected(rows[0].id);
              }}
            />
          </ContextMenu.Surface>
        </ContextMenu>
      )}
    </BmNodeFrame>
  );
}

/** Drop beside the hit row, or into the middle of a container when indented under it. */
function treeDrop(
  row: string,
  boxes: RowDragBox[],
  point: { x: number; y: number },
  byId: ReadonlyMap<string, TreeRowPosition>,
  children: ReturnType<typeof treeChildren>
) {
  if (!boxes.length) return null;
  const boxIndex = boxes.findIndex(box => point.y < box.rect.bottom);
  const at = boxIndex < 0 ? boxes.length - 1 : boxIndex;
  const box = boxes[at];
  const hit = byId.get(box.id);
  if (!hit || hit.row.id === row) return null;
  const relative = (point.y - box.rect.top) / (box.rect.height || 1);
  const line = box.rect.left + 60 + (hit.depth - 1) * TREE_INDENT;
  const inside =
    !hit.parent ||
    (treeContainer(hit.row.kind) && relative >= 0.25 && relative <= 0.75 && point.x >= line);
  const parent = inside ? hit.row : hit.parent;
  if (!parent) return null;
  const siblings = (children.get(parent.id) ?? []).filter(r => r.id !== row);
  const after = relative >= 0.5;
  const index = inside ? siblings.length : siblings.indexOf(hit.row) + (after ? 1 : 0);
  let end = at + 1;
  while (end < boxes.length && (byId.get(boxes[end].id)?.depth ?? 0) > hit.depth) end++;
  return {
    target: { parent: parent.id, index },
    edge: inside || after ? boxes[end - 1].rect.bottom : box.rect.top,
    indent: inside ? hit.depth : hit.depth - 1,
  };
}

export const TreeNode = memo(TreeNodeComponent);
