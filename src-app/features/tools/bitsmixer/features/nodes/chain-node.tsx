import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuComponent, LuSquareArrowOutUpRight } from 'react-icons/lu';
import IconButton from '@mui/joy/IconButton';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { openInstance } from '@/bitsmixer/stores/open-chain';
import { useEditPopper } from '@ui/edit-popper';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { renameChain, sayRefused } from '@/bitsmixer/stores/chain-actions';
import { useRenameAsked } from '@/bitsmixer/stores/rename-request';
import type { ChainNode as ChainNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import {
  chainPortLabel,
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
import { useLineage } from '@/bitsmixer/stores/library-store';
import { InputType, OP_NODE_MIN_WIDTH } from './op-node';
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
      {hint && <HoverHint hint={hint} placement="top" />}
    </>
  );
}

/** An instance's origin in words, from its lineage */
function originWords(t: (key: string) => string, lineage: ReturnType<typeof useLineage>): string {
  if (!lineage || lineage.case === 'unknown') return '';
  if (lineage.case === 'madeByNewer') return t('tools.bitsmixer.library.mark.madeByNewer');
  if (lineage.case === 'notShipped') return t('tools.bitsmixer.library.mark.notShipped');
  if (lineage.case === 'notInLibrary') return t('tools.bitsmixer.library.mark.notInLibrary');
  return t(`tools.bitsmixer.library.origin.${lineage.origin}`);
}

/**
 * The corner button on an instance's header, on hover: opens its definition. Beside the header's
 * Delete button, in room the title keeps clear, so it covers neither the title nor its status icon
 */
function OpenCorner({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation();
  return (
    <IconButton
      size="sm"
      variant="plain"
      className={styles.headerCorner}
      aria-label={t('tools.bitsmixer.chainEdit.open')}
      data-bm-chain-open={nodeId}
      data-export="skip"
      // Not the header's drag
      onMouseDown={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        openInstance(nodeId);
      }}
    >
      <LuSquareArrowOutUpRight aria-hidden />
      <HoverHint hint={() => t('tools.bitsmixer.chainEdit.open')} placement="top" />
    </IconButton>
  );
}

function ChainNodeComponent(props: BmNodeProps<ChainNodeModel>) {
  const { node } = props;
  const { definition } = node;
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { openEditPopper, closeEditPopper } = useEditPopper();
  // The chain's name, renamed in place in the title (its menu's Rename, F2, a new Collapse's)
  const rename = useCallback(() => {
    // A built-in chain's name is fixed: said in words, as its menu item says
    if (isBuiltInChainId(definition.id)) {
      sayRefused(t('tools.bitsmixer.chainEdit.refused.builtIn', { name: definition.card.name }));
      return;
    }
    const title = document.querySelector(
      `[data-bm-node-header="${node.id}"] [data-node-canvas-title]`
    );
    if (!(title instanceof HTMLElement)) return;
    openEditPopper({
      anchorEl: title,
      defaultValue: definition.card.name,
      onConfirm: value => {
        const name = value.trim();
        if (!name) return { valid: false, error: t('tools.bitsmixer.properties.nameNeeded') };
        if ([...name].length > 64)
          return { valid: false, error: t('tools.bitsmixer.properties.nameLong') };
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
    () => originWords(t as unknown as (key: string) => string, lineage),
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

  return (
    <BmNodeFrame
      {...props}
      title={chainTitle(definition)}
      icon={<ChainMark hint={originHint} />}
      accent={chainColor(definition.card)}
      textColor="rgba(0, 0, 0, 0.82)"
      minWidth={OP_NODE_MIN_WIDTH}
      anchorRefs={anchorRefs}
      connectionDefinitions={connectionDefinitions}
      menu
      corner={<OpenCorner nodeId={node.id} />}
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
              param={p.param}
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
      {outputs.map(p => (
        <ResultStrip
          key={p.port}
          ref={anchorRefs.get(p.port) as React.Ref<HTMLDivElement>}
          nodeId={node.id}
          port={p.port}
          firstPortId={outputs[0].port}
          label={chainPortLabel(definition, p)}
          type={p.valueType}
        />
      ))}
    </BmNodeFrame>
  );
}

export const ChainNode = memo(ChainNodeComponent);
