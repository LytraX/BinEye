/**
 * While a wire is dragged over a port it can't go into, a hint beside the port says why and what
 * fits: "This takes bytes or text; this wire carries a record", "Tree view takes
 * parsed data: drop here to add Parse JSON between them". It sits over the canvas, by the port.
 */
import { useLayoutEffect, useRef } from 'react';
import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { twinPortId } from '@features/node-canvas/geometry/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { dropRefusal } from '@/bitsmixer/stores/ports';
import { portByKey, type DropRefusal } from '@shared/tools/bitsmixer/edit/wires';
import { opText, opTitle } from '@shared/tools/bitsmixer/ops';
import styles from './bitsmixer-sheet.module.scss';

type T = ReturnType<typeof useTranslation>['t'];

function carried(t: T, type: string): string {
  return t(`tools.bitsmixer.sheet.carries.${type}`, { defaultValue: type });
}

/** A parameter's words for a record refused on its port (its texts' `fromRecord`), or null */
export function fromRecordText(op: string, param: string): string | null {
  const key = `tools.bitsmixer.ops.${op}.params.${param}.fromRecord`;
  return i18n.exists(key) ? opText(op, `params.${param}.fromRecord`) : null;
}

/** The hint's words for a refusal */
export function dropHintText(t: T, refusal: DropRefusal, target: string): string {
  const base = 'tools.bitsmixer.sheet.drop';
  switch (refusal.kind) {
    case 'parseJson':
      return t(`${base}.parseJson`, { target });
    case 'tree':
      return t(`${base}.tree`, { target, carries: carried(t, refusal.carries) });
    case 'decode':
      return t(`${base}.decode`);
    case 'formatJson':
    case 'recordListJson':
      return t(`${base}.${refusal.kind}`);
    case 'toNumber':
      return t(`${base}.toNumber`);
    case 'perItem':
      return t(`${base}.${refusal.bools ? 'perItemBool' : 'perItem'}`, { target });
    case 'listOfLists':
    case 'listOfRecords':
      return t(
        `${base}.${refusal.kind}${refusal.kind === 'listOfRecords' && refusal.name ? 'Chain' : ''}`,
        {
          op: refusal.name ?? (refusal.op ? opTitle(refusal.op) : ''),
        }
      );
    case 'treeSlots':
      return t('tools.bitsmixer.nodes.treeBuilder.limits.slots');
    case 'treeKeyList':
      return t('tools.bitsmixer.nodes.treeBuilder.wireKeyType');
    case 'loop':
      return t(`${base}.loop`);
    case 'types': {
      const takes = refusal.takes
        .map(type => carried(t, type))
        .reduce((a, b) => t(`${base}.or`, { a, b }));
      return t(`${base}.types`, { takes, carries: carried(t, refusal.carries) });
    }
  }
}

/** Room kept between the hint and the canvas's sides */
const SIDE = 8;

export function DropHint() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const ref = useRef<HTMLDivElement>(null);
  // Kept inside the canvas: centred on the port, shifted in from a side it would cross
  useLayoutEffect(() => {
    const el = ref.current;
    const box = engine.getContainerRect();
    if (!el || !box) return;
    el.style.marginLeft = '0px';
    const r = el.getBoundingClientRect();
    const shift =
      r.left < box.left + SIDE
        ? box.left + SIDE - r.left
        : r.right > box.right - SIDE
          ? box.right - SIDE - r.right
          : 0;
    el.style.marginLeft = `${shift}px`;
  });
  const connectionState = useSheetStore(s => s.connectionState);
  const hoveredPortKey = useSheetStore(s => s.hoveredPortKey);
  const hoveredTwin = useSheetStore(s => s.hoveredTwin);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  if (!connectionState || hoveredPortKey === null) return null;

  const sheet = { nodes, edges };
  const reverse = connectionState.type === 'receiver';
  const hovered = portByKey(sheet, hoveredPortKey, reverse ? 'out' : 'in');
  if (!hovered) return null;
  const origin = { node: connectionState.nodeId, port: connectionState.pointId };
  const to = reverse ? origin : hovered;
  const refusal = dropRefusal(sheet, reverse ? hovered : origin, to);
  // By the socket the wire hovers: the port's side socket or its twin
  const port = engine.getPortWorld(
    hovered.node,
    hoveredTwin ? twinPortId(hovered.port) : hovered.port
  );
  if (!refusal || !port) return null;

  const { x, y, zoom } = engine.getViewport();
  const left = x + port.x * zoom;
  const top = y + port.y * zoom;
  // Near the canvas's top, below the port instead
  const below = top < 72;
  const target = nodes.find(n => n.id === to.node);
  const name = target?.kind === 'monitor.tree' ? t('tools.bitsmixer.nodes.tree.title') : '';
  // A record refused on a parameter that says what to wire instead (Extract file's
  // Entry, "pin the entry's name")
  const instead =
    (refusal.kind === 'formatJson' || (refusal.kind === 'types' && refusal.carries === 'record')) &&
    target?.kind === 'op'
      ? fromRecordText(target.op, to.port)
      : null;
  return (
    <div
      ref={ref}
      className={cc([
        styles.dropHint,
        below && styles.dropHintBelow,
        (refusal.kind === 'parseJson' || refusal.kind === 'toNumber') && styles.dropHintGo,
      ])}
      role="status"
      data-bm-drop-hint={refusal.kind}
      style={{ left, top }}
    >
      {instead
        ? t('tools.bitsmixer.sheet.drop.instead', {
            why: dropHintText(t, refusal, name),
            instead,
          })
        : dropHintText(t, refusal, name)}
    </div>
  );
}
