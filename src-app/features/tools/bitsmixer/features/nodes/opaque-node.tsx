/**
 * A node this build can't use (DOCUMENT_V2's D7): of a kind it doesn't know, or of a newer version
 * of a kind it does. The library's unknown node, titled with its name, else in words where the kind
 * is known (`Hex view`, an op's name), else with the kind's id (`monitor.graph`, `recorder`); its
 * text says what it is in any case. It can be moved and deleted; the document writes it back as it
 * was read.
 */
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { nodePoint, portDescription, useNodePortWiring } from './node-ports';
import type { TranslationKey } from '@i18n';
import { ChainMark } from './chain-node';
import { opaqueKind, opaqueKindTitle } from '@shared/tools/bitsmixer/node-titles';
import { CHAIN_TEXT, chainColor, nodeTitle } from './node-look';
import { NodeMenu, type NodeMenuAt } from './node-menu';
import styles from './bm-node.module.scss';
import type { OpaqueNode } from '@shared/tools/bitsmixer/projection/sheet';
import { treeDocumentProblem } from '@shared/format/bitsmixer/schema';
import { themeCssColor } from '@shared/theme/theme';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

const SELECTED = themeCssColor('tools.bitsmixer.nodes.selected');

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
      textColor={CHAIN_TEXT}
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
  const [menuAt, setMenuAt] = useState<NodeMenuAt | null>(null);
  const selected = useSheetStore(s => s.selected.includes(props.node.id));
  const raw = props.node.raw as Record<string, unknown>;
  if (raw.type === 'chain') return <OpaqueChain {...props} />;
  const kind = opaqueKind(raw);
  const known = opaqueKindTitle(raw);
  const treeProblem = kind === 'tree' ? treeDocumentProblem(raw) : undefined;
  return (
    <>
      <UnknownNode
        {...props}
        kindName={nodeTitle(props.node)}
        onMore={e => setMenuAt({ anchor: e.currentTarget })}
        onHeaderContextMenu={e => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          e.preventDefault();
          setMenuAt({ anchor: { x: e.clientX, y: e.clientY } });
        }}
        moreOpen={menuAt !== null}
        selectedColor={selected ? SELECTED : undefined}
        text={
          treeProblem
            ? t('tools.bitsmixer.nodes.treeBuilder.brokenOutline', {
                rule: t('tools.bitsmixer.nodes.treeBuilder.outlineProblems.' + treeProblem),
              })
            : known
              ? t('tools.bitsmixer.nodes.opaque.newer', { title: known })
              : t('tools.bitsmixer.nodes.opaque.hint', { type: kind })
        }
      />
      <NodeMenu nodeId={props.node.id} at={menuAt} onClose={() => setMenuAt(null)} />
    </>
  );
}

export const OpaqueFrame = memo(OpaqueFrameComponent);
