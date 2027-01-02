/** The Variables node: a group of the document's variables, with an output for each */
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { outputText } from '@shared/tools/bitsmixer/projection/variables';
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
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

/** What an output gives, from the document: the engine has only those that something takes */
function VariableRow({
  ref,
  node,
  port,
  name,
}: {
  ref?: React.Ref<HTMLDivElement>;
  node: VariablesNodeModel;
  port: string;
  name: string;
}) {
  const { t } = useTranslation();
  const text = outputText(node, port);
  return (
    <div
      ref={ref}
      className={nodeStyles.strip}
      data-node-canvas-port-row
      data-bm-result-node={node.id}
      data-bm-result-port={port}
    >
      <span className={nodeStyles.stripName} data-bm-output-name>
        {name}
      </span>
      <span className={text ? nodeStyles.stripText : nodeStyles.stripQuiet}>
        {text === null
          ? t(`${K}.noValue`)
          : text || t('tools.bitsmixer.strip.empty')}
      </span>
    </div>
  );
}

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
      {ports.map(({ id, label = id }) => (
        <VariableRow
          key={id}
          ref={anchors.get(id) as React.Ref<HTMLDivElement>}
          node={node}
          port={id}
          name={label}
        />
      ))}
    </BmNodeFrame>
  );
}

export const VariablesNode = memo(VariablesNodeComponent);
