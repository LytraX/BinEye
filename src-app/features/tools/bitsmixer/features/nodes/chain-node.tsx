import { NodeActionButton } from './node-action-button';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuComponent, LuSquareArrowOutUpRight } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { openInstance, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useEditPopper } from '@ui/edit-popper';
import { sizedParam } from '@shared/tools/bitsmixer/op-spec';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { chainNameProblem } from '../surface/chain-properties';
import { renameChain, sayRefused } from '@/bitsmixer/stores/chain-actions';
import { useRenameAsked } from '@/bitsmixer/stores/rename-request';
import type { ChainNode as ChainNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import {
  chainPortLabel,
  chainText,
  chainTitle,
  promotedParams,
} from '@shared/tools/bitsmixer/chain-texts';
import {
  nodePoint,
  portDescription,
  useNodePortWiring,
  usePortAnchors,
  useVisiblePortRows,
} from './node-ports';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { CHAIN_TEXT, chainColor } from './node-look';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { originText } from '@/bitsmixer/features/library/chain-row';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { InputType } from './op-node/input-type';
import { OP_NODE_MIN_WIDTH } from '@shared/tools/bitsmixer/edit/node-rows';
import { PassLine } from './op-node/pass-line';
import { isBypassed, passingPair } from '@shared/tools/bitsmixer/edit/bypass';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import styles from './bm-node.module.scss';

/**
 * The chain mark before a title; on an instance, its hover says where the chain comes from (1.7):
 * built in, in the library, in this document only, or that the document's copy is used
 */
export function ChainMark({ hint }: { hint?: () => string }) {
  return (
    <>
      <LuComponent className={styles.chainMark} aria-hidden />
      {hint && <HoverHint kind="state" hint={hint} placement="top" />}
    </>
  );
}

function ChainNodeComponent(props: BmNodeProps<ChainNodeModel>) {
  const { node } = props;
  const { definition } = node;
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { openEditPopper, closeEditPopper } = useEditPopper();
  // The chain's name, renamed in place in the title from its menu or with F2.
  const rename = useCallback(() => {
    // Built-in names are fixed, including requests made through the keyboard.
    if (isBuiltInChainId(definition.id)) {
      sayRefused(t('tools.bitsmixer.chainEdit.refused.builtIn', { name: definition.card.name }));
      return;
    }
    if (shownReadOnly()) {
      sayRefused(t('tools.bitsmixer.chainEdit.renameReadOnly'));
      return;
    }
    const title = document.querySelector(
      `[data-bm-node-header="${node.id}"] [data-node-canvas-title]`
    );
    if (!(title instanceof HTMLElement)) return;
    openEditPopper({
      anchorEl: title,
      defaultValue: definition.card.name,
      takesOnLeave: true,
      onConfirm: value => {
        if (value === definition.card.name) return;
        const name = value.trim();
        const problem = chainNameProblem(name, t);
        if (problem) return { valid: false, error: problem };
        if (name !== definition.card.name)
          renameChain({ id: definition.id, hash: definition.hash }, name);
        closeEditPopper();
      },
      onClose: () => closeEditPopper(),
    });
  }, [node.id, definition, openEditPopper, closeEditPopper, t]);
  useRenameAsked(node.id, rename);
  const lineage = useLineage(definition);
  const originHint = useCallback(
    () => (lineage ? originText(asTr(t), lineage.origin, lineage.case) : ''),
    [t, lineage]
  );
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
      return promotion
        ? chainPortLabel(
            definition,
            { port: promotion.id, name: promotion.name, param: true },
            language
          )
        : chainText(definition, field, field, language);
    },
    [definition, promotions, language]
  );
  const { drawnIds, locks } = useVisiblePortRows(rowSpec, params, wired, wiredOuts, { label });
  const visible = useMemo(() => promotions.filter(p => drawnIds.has(p.id)), [promotions, drawnIds]);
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
    const description = (port: { port: string; name: string; param?: boolean }) =>
      portDescription(
        chainText(
          definition,
          `${port.param ? 'params' : 'ports'}.${port.port}.tooltip`,
          chainPortLabel(definition, port, language),
          language
        )
      );
    return [
      ...inputs.map(p =>
        nodePoint(p.port, 'receiver', 0.5, p.valueType, types.ins.get(p.port), description(p))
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
                description({ port: p.id, name: p.name, param: true })
              ),
            ]
          : []
      ),
      ...outputs.map(p =>
        nodePoint(p.port, 'transmitter', 0.5, p.valueType, types.outs.get(p.port), description(p))
      ),
    ];
  }, [definition, inputs, outputs, visible, types, language]);

  const openAction = {
    id: 'open',
    hint: t('tools.bitsmixer.chainEdit.open'),
    onClick: () => openInstance(node.id),
  };

  return (
    <BmNodeFrame
      {...props}
      title={chainTitle(definition)}
      icon={<ChainMark hint={originHint} />}
      accent={chainColor(definition.card)}
      textColor={CHAIN_TEXT}
      minWidth={OP_NODE_MIN_WIDTH}
      anchorRefs={anchorRefs}
      connectionDefinitions={connectionDefinitions}
      // Bypassed (its definition's pair): drawn as a bypassed op is, the pair's line across
      bypassed={isBypassed(node)}
      underlay={(() => {
        const pair = passingPair(node);
        return pair ? (
          <PassLine fromRef={anchorRefs.get(pair.from)} toRef={anchorRefs.get(pair.to)} />
        ) : undefined;
      })()}
      actions={{ right: [{ ...openAction, icon: <LuSquareArrowOutUpRight /> }] }}
      onHeaderDoubleClick={e => {
        e.stopPropagation();
        openInstance(node.id);
      }}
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
              <span className={styles.inputLabel}>{chainPortLabel(definition, p)}</span>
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
              param={sizedParam(rowSpec, p.param, params)}
              paramId={p.id}
              label={chainPortLabel(definition, { port: p.id, name: p.name, param: true })}
              value={params[p.id]}
              form={node.forms?.[p.id]}
              wiredFrom={wired.get(p.id) ?? null}
              lockedBy={locks.get(p.id) ?? null}
            />
          ))}
        </div>
      )}
      {!inputs.length && !outputs.length && (
        <div className={styles.emptyChain}>
          <div>{t('tools.bitsmixer.chainEdit.noPorts')}</div>
          <NodeActionButton onClick={openAction.onClick}>{openAction.hint}</NodeActionButton>
        </div>
      )}
      {outputs.map(p => {
        const name = chainPortLabel(definition, p, language);
        return (
          <ResultStrip
            key={p.port}
            ref={anchorRefs.get(p.port) as React.Ref<HTMLDivElement>}
            nodeId={node.id}
            port={p.port}
            firstPortId={outputs[0].port}
            // Several outputs are named before their values, as an op's; one keeps its label
            // after its value
            {...(outputs.length > 1 ? { name, nameTitle: name } : { label: name })}
            // In this sheet: a list where the chain runs per item
            type={types.outs.get(p.port) ?? p.valueType}
            errorOnTwoLines
          />
        );
      })}
    </BmNodeFrame>
  );
}

export const ChainNode = memo(ChainNodeComponent);
