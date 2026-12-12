/**
 * The Tree monitor's node (bitsmixer-nodes.md 2.5; UI.md, "The Tree monitor"): its view
 * (`tree-monitor-view.tsx`) in the canvas's frame, the corner's resize, the port on the bar and a
 * port per pin.
 */
import React, { memo, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { portGlyph } from '../node-ports';
import {
  MONITOR_IN,
  type TreeMonitorNode as TreeMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { TREE_MONITOR_MIN_SIZE } from '@/bitsmixer/stores/node-sizes';
import { BmNodeFrame, type BmNodeProps } from '../bm-node-frame';
import { monitorHeader } from '../monitor-header';
import { useCornerResize } from '../use-corner-resize';
import { CornerHandle } from '../monitor-view';
import { TreeMonitorView } from './tree-monitor-view';

function TreeMonitorComponent(props: BmNodeProps<TreeMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  // The corner handle: the rows follow the drag
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    TREE_MONITOR_MIN_SIZE
  );
  // Each pin's port is anchored to its row in the Pins section (refs kept per pin id)
  const pinRefs = useRef(new Map<string, React.RefObject<HTMLElement | null>>());
  const pinKey = node.pins.map(p => `${p.id}:${p.type}`).join(',');
  const anchorRefs = useMemo(() => {
    const m = new Map<string, React.RefObject<HTMLElement | null>>([[MONITOR_IN, barRef]]);
    for (const p of node.pins) {
      let ref = pinRefs.current.get(p.id);
      if (!ref) {
        ref = React.createRef<HTMLElement>();
        pinRefs.current.set(p.id, ref);
      }
      m.set(p.id, ref);
    }
    return m;
    // pinKey: the pins' ids and types
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey]);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      ...node.pins.map(p => ({
        id: p.id,
        type: 'transmitter' as const,
        x: 1,
        y: 0.9,
        dataType: p.type,
        // A list pin's glyph is stacked
        ...portGlyph(p.type),
        description: { key: 'tools.bitsmixer.nodes.tree.pins.port' as TranslationKey },
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
      {
        id: MONITOR_IN,
        type: 'receiver',
        x: 0,
        y: 0.05,
        dataType: 'record',
        glyph: 'framedSquare',
        description: { key: 'tools.bitsmixer.nodes.tree.input' as TranslationKey },
        positionMode: 'anchor',
        anchorId: MONITOR_IN,
        anchorVerticalAlign: 'center',
      },
    ],
    // pinKey: the pins' ids and types
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pinKey]
  );
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t('tools.bitsmixer.nodes.tree.viewOnly'))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      menu
    >
      <TreeMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        pinAnchors={anchorRefs}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.tree.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

export const TreeMonitorNode = memo(TreeMonitorComponent);
