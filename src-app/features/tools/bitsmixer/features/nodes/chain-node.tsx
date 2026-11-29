import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuComponent } from 'react-icons/lu';
import type { ChainNode as ChainNodeModel } from '@/bitsmixer/stores/types';
import {
  chainPorts,
  chainText,
  chainTitle,
  promotedParams,
} from '@/bitsmixer/stores/chain-interface';
import {
  nodePoint,
  portDescription,
  useNodePortWiring,
  usePortAnchors,
  useVisiblePortRows,
} from './node-ports';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { chainColor } from './node-look';
import { InputType, OP_NODE_MIN_WIDTH } from './op-node';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

export function ChainMark() {
  return <LuComponent className={styles.chainMark} aria-hidden />;
}

function ChainNodeComponent(props: BmNodeProps<ChainNodeModel>) {
  const { node } = props;
  const { definition } = node;
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { inputs, outputs } = useMemo(() => chainPorts(definition), [definition]);
  const promotions = useMemo(() => promotedParams(definition), [definition]);
  const { wired, wiredOuts, types } = useNodePortWiring(node.id);
  const params = Object.fromEntries(promotions.map(p => [p.id, node.params[p.id] ?? p.value]));
  const rowSpec = useMemo(
    () => ({
      id: definition.id,
      params: promotions.map(p => ({ ...p.param, id: p.id, default: p.value })),
    }),
    [definition.id, promotions]
  );
  const label = useCallback(
    (field: string) => {
      const promotion = promotions.find(p => field === `params.${p.id}.label`);
      return chainText(definition, field, promotion?.name ?? field, language);
    },
    [definition, promotions, language]
  );
  const { shownIds, locks } = useVisiblePortRows(rowSpec, params, wired, wiredOuts, label);
  const visible = useMemo(() => promotions.filter(p => shownIds.has(p.id)), [promotions, shownIds]);
  const anchorIds = useMemo(
    () => [
      ...inputs.map(p => p.port),
      ...promotions.filter(p => p.param.port).map(p => p.id),
      ...outputs.map(p => p.port),
    ],
    [inputs, outputs, promotions]
  );
  const anchorRefs = usePortAnchors(anchorIds);
  const connectionDefinitions = useMemo(() => {
    const description = (field: string, name: string) =>
      portDescription(
        chainText(
          definition,
          `${field}.tooltip`,
          chainText(definition, `${field}.label`, name, language),
          language
        )
      );
    return [
      ...inputs.map(p =>
        nodePoint(
          p.port,
          'receiver',
          0.5,
          p.valueType,
          types.ins.get(p.port),
          description(`ports.${p.port}`, p.name)
        )
      ),
      ...visible.flatMap(p =>
        p.param.port
          ? [
              nodePoint(
                p.id,
                'receiver',
                0.5,
                p.param.port.type,
                types.ins.get(p.id),
                description(`params.${p.id}`, p.name)
              ),
            ]
          : []
      ),
      ...outputs.map(p =>
        nodePoint(
          p.port,
          'transmitter',
          0.5,
          p.valueType,
          types.outs.get(p.port),
          description(`ports.${p.port}`, p.name)
        )
      ),
    ];
  }, [definition, inputs, outputs, visible, types, language]);

  return (
    <BmNodeFrame
      {...props}
      title={chainTitle(definition)}
      icon={<ChainMark />}
      accent={chainColor(definition.card)}
      textColor="rgba(0, 0, 0, 0.82)"
      minWidth={OP_NODE_MIN_WIDTH}
      anchorRefs={anchorRefs}
      connectionDefinitions={connectionDefinitions}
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
              lockedBy={locks.get(p.id) ?? null}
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
