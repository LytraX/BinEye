import { createRef, memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuComponent } from 'react-icons/lu';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { ChainNode as ChainNodeModel } from '@/bitsmixer/stores/types';
import {
  chainPorts,
  chainText,
  chainTitle,
  promotedParams,
} from '@/bitsmixer/stores/chain-interface';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { chainColor } from './node-look';
import { InputType, OP_NODE_MIN_WIDTH, portGlyph } from './op-node';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

export function ChainMark() {
  return <LuComponent className={styles.chainMark} aria-hidden />;
}

function ChainNodeComponent(props: BmNodeProps<ChainNodeModel>) {
  const { node } = props;
  const { definition } = node;
  useTranslation();
  const { inputs, outputs } = useMemo(() => chainPorts(definition), [definition]);
  const promotions = useMemo(() => promotedParams(definition), [definition]);
  const edges = useSheetStore(s => s.edges);
  const wired = new Map(
    edges.filter(e => e.to.node === node.id).map(e => [e.to.port, e.from.node])
  );
  const params = Object.fromEntries(promotions.map(p => [p.id, node.params[p.id] ?? p.value]));
  const visible = promotions.filter(p => {
    const when = p.param.visibleWhen;
    if (wired.has(p.id) || !when) return true;
    const value = params[when.param];
    return 'equals' in when ? value === when.equals : when.in.some(choice => value === choice);
  });
  const anchorRefs = useMemo(() => {
    return new Map<string, React.RefObject<HTMLElement | null>>(
      [...inputs.map(p => p.port), ...promotions.map(p => p.id), ...outputs.map(p => p.port)].map(
        id => [id, createRef<HTMLElement>()]
      )
    );
  }, [inputs, outputs, promotions]);
  const port = (
    id: string,
    valueType: string,
    direction: 'receiver' | 'transmitter'
  ): ConnectionPointDefinition => ({
    id,
    type: direction,
    x: direction === 'receiver' ? 0 : 1,
    y: 0.5,
    dataType: valueType,
    ...portGlyph(valueType),
    positionMode: 'anchor',
    anchorId: id,
    anchorVerticalAlign: 'center',
  });

  return (
    <BmNodeFrame
      {...props}
      title={chainTitle(definition)}
      icon={<ChainMark />}
      accent={chainColor(definition.card)}
      textColor="rgba(0, 0, 0, 0.82)"
      minWidth={OP_NODE_MIN_WIDTH}
      anchorRefs={anchorRefs}
      connectionDefinitions={[
        ...inputs.map(p => port(p.port, p.valueType, 'receiver')),
        ...visible.flatMap(p => (p.param.port ? [port(p.id, p.param.port.type, 'receiver')] : [])),
        ...outputs.map(p => port(p.port, p.valueType, 'transmitter')),
      ]}
      menu
    >
      {(inputs.length > 0 || visible.length > 0) && (
        <div className={styles.body}>
          {inputs.map(p => (
            <div
              key={p.port}
              ref={anchorRefs.get(p.port) as React.Ref<HTMLDivElement>}
              className={styles.inputRow}
              data-node-canvas-port-row
            >
              <span className={styles.inputLabel}>
                {chainText(definition, `ports.${p.port}.label`, p.name)}
              </span>
              <span className={styles.inputType}>
                <InputType nodeId={node.id} port={p.port} type={p.valueType} />
              </span>
            </div>
          ))}
          {visible.map(p => (
            <ParamRow
              key={p.id}
              ref={p.param.port ? (anchorRefs.get(p.id) as React.Ref<HTMLSpanElement>) : undefined}
              nodeId={node.id}
              opId={p.op}
              param={p.param}
              paramId={p.id}
              label={chainText(definition, `params.${p.id}.label`, p.name)}
              value={params[p.id]}
              form={node.forms?.[p.id]}
              wiredFrom={wired.get(p.id) ?? null}
            />
          ))}
        </div>
      )}
      {outputs.map(p => (
        <ResultStrip
          key={p.port}
          ref={anchorRefs.get(p.port) as React.Ref<HTMLDivElement>}
          nodeId={node.id}
          port={p.port}
          firstPortId={outputs[0].port}
          label={chainText(definition, `ports.${p.port}.label`, p.name)}
          type={p.valueType}
        />
      ))}
    </BmNodeFrame>
  );
}

export const ChainNode = memo(ChainNodeComponent);
