/**
 * A node of a kind this build doesn't know (a newer BinEye's, DOCUMENT_V2's D7): the library's
 * unknown node, named after its kind (`monitor.graph`, `recorder`). It can be moved and deleted;
 * the document writes it back as it was read.
 */
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { nodePoint, portDescription, useNodePortWiring } from './node-ports';
import type { TranslationKey } from '@i18n';
import { ChainMark } from './chain-node';
import { chainColor } from './node-look';
import styles from './bm-node.module.scss';
import type { OpaqueNode } from '@shared/tools/bitsmixer/projection/sheet';
import { treeDocumentProblem } from '@shared/format/bitsmixer/schema';

function OpaqueChain(props: BmNodeProps<OpaqueNode>) {
  const { node } = props;
  const { t } = useTranslation();
  const { wired, wiredOuts, types } = useNodePortWiring(node.id);
  const connectionDefinitions = useMemo(() => {
    const points = (ids: string[], direction: 'receiver' | 'transmitter') =>
      ids.map((id, i) =>
        nodePoint(
          id,
          direction,
          (i + 1) / (ids.length + 1),
          undefined,
          (direction === 'receiver' ? types.ins : types.outs).get(id),
          portDescription(id),
          false
        )
      );
    return [...points([...wired.keys()], 'receiver'), ...points([...wiredOuts], 'transmitter')];
  }, [wired, wiredOuts, types]);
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
      connectionDefinitions={connectionDefinitions}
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
  const earlierTree =
    kind === 'tree' &&
    raw.treeVersion === 1 &&
    !Object.prototype.hasOwnProperty.call(raw, 'outline');
  const treeProblem = kind === 'tree' ? treeDocumentProblem(raw) : undefined;
  return (
    <UnknownNode
      {...props}
      kindName={earlierTree || treeProblem ? t('tools.bitsmixer.nodes.treeBuilder.title') : kind}
      text={
        earlierTree
          ? t('tools.bitsmixer.nodes.treeBuilder.earlierShape')
          : treeProblem
            ? t('tools.bitsmixer.nodes.treeBuilder.brokenOutline', {
                rule: t('tools.bitsmixer.nodes.treeBuilder.outlineProblems.' + treeProblem),
              })
            : kind === 'monitor.tree' && typeof raw.kindVersion === 'number'
              ? t('tools.bitsmixer.nodes.opaque.newer', { type: kind, version: raw.kindVersion })
              : t('tools.bitsmixer.nodes.opaque.hint', { type: kind })
      }
    />
  );
}

export const OpaqueFrame = memo(OpaqueFrameComponent);
