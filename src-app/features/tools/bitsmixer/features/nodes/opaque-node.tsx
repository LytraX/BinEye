/**
 * A node of a kind this build doesn't know (a newer BinEye's, DOCUMENT_V2's D7): the library's
 * unknown node, named after its kind (`monitor.graph`, `recorder`). It can be moved and deleted;
 * the document writes it back as it was read.
 */
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import type { BmNodeProps } from './bm-node-frame';
import type { OpaqueNode } from '@/bitsmixer/stores/types';

function OpaqueFrameComponent(props: BmNodeProps<OpaqueNode>) {
  const { t } = useTranslation();
  const raw = props.node.raw as Record<string, unknown>;
  const kind =
    typeof raw.monitorType === 'string'
      ? `${String(raw.type)}.${raw.monitorType}`
      : String(raw.type);
  return (
    <UnknownNode
      {...props}
      kindName={kind}
      text={
        // A kind this build knows, of a newer version (a Tree monitor's kindVersion 2, task 120)
        kind === 'monitor.tree' && typeof raw.kindVersion === 'number'
          ? t('tools.bitsmixer.nodes.opaque.newer', { type: kind, version: raw.kindVersion })
          : t('tools.bitsmixer.nodes.opaque.hint', { type: kind })
      }
    />
  );
}

export const OpaqueFrame = memo(OpaqueFrameComponent);
