/** The Variables node: a group of the document's variables, with an output for each */
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import type { VariablesNode as VariablesNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { VARIABLES_WIDTH } from '@shared/tools/bitsmixer/edit/node-sizes';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import {
  nodePoint,
  portDescription,
  useNodePortWiring,
  usePortAnchors,
} from '@/bitsmixer/features/nodes/node-ports';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

function VariablesNodeComponent(props: BmNodeProps<VariablesNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const ports = useMemo(() => portsOf(node), [node]);
  const { types } = useNodePortWiring(node.id);
  const anchors = usePortAnchors(useMemo(() => ports.map(({ id }) => id), [ports]));
  const definitions = useMemo(
    () =>
      ports.map(({ id, type, label = id }) =>
        nodePoint(id, 'transmitter', 0.5, type, types.outs.get(id), portDescription(label))
      ),
    [ports, types]
  );
  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={VARIABLES_WIDTH}
      connectionDefinitions={definitions}
      anchorRefs={anchors}
    >
      {!ports.length && (
        <div className={nodeStyles.emptyChain}>
          {t(node.definition ? `${K}.none` : `${K}.missing`)}
        </div>
      )}
      {ports.map(({ id, type, label = id }) => (
        <ResultStrip
          key={id}
          ref={anchors.get(id) as React.Ref<HTMLDivElement>}
          nodeId={node.id}
          port={id}
          firstPortId={ports[0].id}
          name={label}
          nameTitle={label}
          type={types.outs.get(id) ?? type}
        />
      ))}
    </BmNodeFrame>
  );
}

export const VariablesNode = memo(VariablesNodeComponent);
