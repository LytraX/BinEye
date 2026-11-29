/**
 * A node of a kind this build doesn't know (a newer BinEye's, DOCUMENT_V2's D7): the library's
 * unknown node, named after its kind (`monitor.graph`, `recorder`). It can be moved and deleted;
 * the document writes it back as it was read.
 */
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { ChainMark } from './chain-node';
import { chainColor } from './node-look';
import styles from './bm-node.module.scss';
import type { OpaqueNode } from '@/bitsmixer/stores/types';

function OpaqueChain(props: BmNodeProps<OpaqueNode>) {
  const { node } = props;
  const { t } = useTranslation();
  const edges = useSheetStore(s => s.edges);
  const connections = (type: 'receiver' | 'transmitter'): ConnectionPointDefinition[] => {
    const ends = edges.map(e => (type === 'receiver' ? e.to : e.from));
    const ports = [...new Set(ends.filter(e => e.node === node.id).map(e => e.port))];
    return ports.map((id, i) => ({
      id,
      type,
      x: type === 'receiver' ? 0 : 1,
      y: (i + 1) / (ports.length + 1),
    }));
  };
  const notice = node.chainNotice;
  const id = typeof node.raw.chain === 'string' ? node.raw.chain : node.raw.type;
  return (
    <BmNodeFrame
      {...props}
      title={String(notice?.values.name ?? id)}
      accent={chainColor({})}
      textColor="rgba(0, 0, 0, 0.82)"
      icon={<ChainMark />}
      minWidth={300}
      connectionDefinitions={[...connections('receiver'), ...connections('transmitter')]}
    >
      <div className={styles.opaqueChainNote}>
        {notice
          ? t(notice.key as TranslationKey, notice.values)
          : t('tools.bitsmixer.nodes.opaque.hint', { type: node.raw.type })}
      </div>
    </BmNodeFrame>
  );
}

function OpaqueFrameComponent(props: BmNodeProps<OpaqueNode>) {
  const { t } = useTranslation();
  const raw = props.node.raw as Record<string, unknown>;
  if (raw.type === 'chain') return <OpaqueChain {...props} />;
  const kind =
    typeof raw.monitorType === 'string'
      ? `${String(raw.type)}.${raw.monitorType}`
      : String(raw.type);
  return (
    <UnknownNode
      {...props}
      kindName={kind}
      text={
        // A kind this build knows, of a newer version (a Tree monitor's kindVersion 2)
        kind === 'monitor.tree' && typeof raw.kindVersion === 'number'
          ? t('tools.bitsmixer.nodes.opaque.newer', { type: kind, version: raw.kindVersion })
          : t('tools.bitsmixer.nodes.opaque.hint', { type: kind })
      }
    />
  );
}

export const OpaqueFrame = memo(OpaqueFrameComponent);
