/**
 * The Request node: what is sent in a few words, Send, and the reply's parts as outputs. All of a
 * request is edited in the sidebar (request-editor.tsx); the node has the address and the method.
 * An input that nothing is wired into has no row until it is asked for.
 */
import { memo, useMemo } from 'react';
import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuPictureInPicture2 } from 'react-icons/lu';
import { REQUEST_WIDTH } from '@shared/tools/bitsmixer/edit/node-sizes';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { portLabel } from '@shared/tools/bitsmixer/port-names';
import type { BmPort } from '@shared/tools/bitsmixer/projection/ports';
import { requestRemovedWires, showsOutput } from '@shared/tools/bitsmixer/projection/request';
import { hasPart } from '@shared/tools/bitsmixer/projection/request-graph';
import { isPlainAddress } from '@shared/tools/bitsmixer/projection/request-build';
import {
  FILE_OUT,
  type RequestNode as RequestModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { templateSlotOf } from '@shared/tools/bitsmixer/projection/template';
import { formatSize } from '@shared/utils/format-size';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { NodeFold } from '@/bitsmixer/features/nodes/node-fold';
import {
  nodePoint,
  portDescription,
  useNodePortWiring,
  usePortAnchors,
} from '@/bitsmixer/features/nodes/node-ports';
import { InputType } from '@/bitsmixer/features/nodes/op-node/input-type';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import { WireNotice } from '@/bitsmixer/features/nodes/template-slots';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { editInSidebar, editInWindow } from '@/bitsmixer/features/sidebar/edit-input';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useRequestFacts, type KeptReply } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useFilledAddress } from '@/bitsmixer/features/variables/named-values';
import { AddressField } from './address-field';
import { keepCookies } from './keep-cookies';
import { canKeepCopy, keepCopy } from './keep-copy';
import { removeReply } from './remove-reply';
import { holdsText, statusText } from './request-words';
import { SendRow } from './send-row';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';

/** Why a reply that came with the document has no such part; null for one that it has */
function notSavedText(port: string, { values, stored }: KeptReply): string | null {
  if (!stored || hasPart(values, port)) return null;
  const { record } = stored;
  const steps = port === 'redirects' ? (record.redirects ?? []) : [record];
  const isCookie = (step: (typeof steps)[number]) =>
    'headers' in step && [...step.headers, ...(step.trailers ?? [])].some(one => one.isCovered);
  if (port === 'replyCookies') return i18n.t(`${K}.notSaved.any`);
  if (steps.some(step => 'isCovered' in step && step.isCovered))
    return i18n.t(`${K}.notSaved.secret`);
  return i18n.t(`${K}.notSaved.${steps.some(isCookie) ? 'cookies' : 'size'}`);
}

/** What an output's row says of the reply, a record as the Tree view says it; its body has a strip */
function partText(port: string, kept: KeptReply): string {
  const { reply: whole, values, cookies } = kept;
  const { status, headers, reply, raw, covered } = values;
  const notSaved = notSavedText(port, kept);
  if (notSaved !== null) return notSaved;
  const coveredWord = i18n.t('tools.bitsmixer.covered.word');
  if (port === 'status') return String(status);
  if (port === 'replyCookies')
    return cookies.length
      ? `${i18n.t(`${K}.cookies`, { count: cookies.length })} · ${coveredWord}`
      : i18n.t(`${K}.noCookies`);
  if (port === 'raw') {
    if (!raw) return i18n.t(`${K}.tooLarge`);
    const size = formatSize(whole.raw.size);
    if (covered.includes('raw')) return `${size} · ${coveredWord}`;
    return `${size} · HTTP/${whole.http} ${statusText(whole)}`;
  }
  if (port === 'redirects') {
    const count = whole.redirects?.length ?? 0;
    if (values.redirects === undefined) return i18n.t(`${K}.redirectsTooLarge`);
    const items = `[ ${i18n.t('tools.bitsmixer.nodes.tree.items', { count })} ]`;
    return covered.includes('redirects') ? `${items} · ${coveredWord}` : items;
  }
  const record: object = JSON.parse(port === 'replyHeaders' ? headers : reply);
  const count = Object.keys(record).length;
  return `{ ${i18n.t('tools.bitsmixer.nodes.tree.members', { count })} }`;
}

function RequestNodeComponent({ node, ...props }: BmNodeProps<RequestModel>) {
  const { t } = useTranslation();
  const { id, advanced = false } = node;
  const readOnly = useShownReadOnly();
  const { wired, wiredOuts, types } = useNodePortWiring(id);
  const { kept, saved } = useRequestFacts(id);
  const values = kept?.values;
  const isJoined = kept?.reply.raw.isJoined;
  const ports = useMemo(() => portsOf(node), [node]);
  const isWired = (port: string) => wired.has(port);
  const inputs = ports.filter(p => p.direction === 'in' && p.id !== 'address');
  const named = inputs.filter(({ id: port }) => templateSlotOf(port) !== null || isWired(port));
  const more = inputs.filter(port => !named.includes(port));
  const rows = advanced ? [...named, ...more] : named;
  const outputs = ports.filter(
    p => p.direction === 'out' && showsOutput(p.id, node, port => wiredOuts.has(port))
  );

  const shownKey = [
    ...['address', ...rows.map(port => port.id)].map(port => `in ${port}`),
    ...outputs.map(port => `out ${port.id}`),
  ].join('\n');
  const portIds = useMemo(
    () => shownKey.split('\n').map(key => key.slice(key.indexOf(' ') + 1)),
    [shownKey]
  );
  const anchors = usePortAnchors(portIds);
  const definitions = useMemo(
    () =>
      portIds.flatMap((port, at) => {
        const def = ports.find(p => p.id === port);
        if (!def) return [];
        const isIn = def.direction === 'in';
        const carried = isIn ? types.ins.get(port) : types.outs.get(port);
        return nodePoint(
          port,
          isIn ? 'receiver' : 'transmitter',
          (at + 1) / (portIds.length + 1),
          def.type,
          carried,
          port === 'raw' && isJoined
            ? { key: `${K}.rawJoined` }
            : portDescription(portLabel(node, def) ?? port)
        );
      }),
    [portIds, ports, types, node, isJoined]
  );
  const filled = useFilledAddress(node);
  const removed = requestRemovedWires.get(node);
  const menuItems = [
    ...(canKeepCopy(kept) ? [{ label: t(`${K}.keepCopy`), onAction: () => keepCopy(node) }] : []),
    ...(kept?.cookies.length
      ? [{ label: t(`${K}.keepCookies.openOnNode`), onAction: () => keepCookies(node) }]
      : []),
    ...(kept || saved?.unread
      ? [{ label: t(`${K}.removeReply.open`), onAction: () => void removeReply(node) }]
      : []),
  ];

  const inputRow = (port: BmPort) => (
    <div
      key={port.id}
      className={cc([nodeStyles.inputRow, styles.input])}
      data-node-canvas-port-row
      data-bm-request-input={port.id}
    >
      <span
        ref={anchors.get(port.id)}
        className={cc([
          nodeStyles.inputLabel,
          templateSlotOf(port.id) !== null && nodeStyles.slotName,
        ])}
      >
        {portLabel(node, port)}
      </span>
      <span className={nodeStyles.inputType}>
        <InputType nodeId={id} port={port.id} type={types.ins.get(port.id) ?? port.type} />
      </span>
    </div>
  );

  return (
    <BmNodeFrame
      {...props}
      node={node}
      {...inputHeader(node)}
      width={REQUEST_WIDTH}
      menuItems={readOnly || !menuItems.length ? undefined : menuItems}
      connectionDefinitions={definitions}
      anchorRefs={anchors}
    >
      <div className={styles.node} data-bm-request={id}>
        <div className={styles.head} onMouseDown={e => e.stopPropagation()}>
          <AddressField
            node={node}
            isWired={isWired('address')}
            most={3}
            width={REQUEST_WIDTH}
            methodRef={anchors.get('address')}
          />
          <div className={styles.holds}>
            <span className={styles.holdsText}>
              {!isWired('address') && isPlainAddress(filled ?? node.address) && (
                <>
                  <span className={styles.plain}>{t(`${K}.holds.plain`)}</span>
                  {' · '}
                </>
              )}
              {holdsText(node, isWired)}
            </span>
            {!readOnly && (
              <span className={styles.edits}>
                <NodeActionButton data-bm-request-edit={id} onClick={() => editInSidebar(id)}>
                  {t('tools.bitsmixer.sidebar.edit')}
                </NodeActionButton>
                {hasSidebarWindow && (
                  <NodeActionButton
                    className={styles.editInWindow}
                    aria-label={t('tools.bitsmixer.sidebar.editInWindow')}
                    hint={t('tools.bitsmixer.sidebar.editInWindow')}
                    data-bm-request-window={id}
                    onClick={() => editInWindow(id)}
                  >
                    <LuPictureInPicture2 aria-hidden />
                  </NodeActionButton>
                )}
              </span>
            )}
          </div>
        </div>
        {named.map(inputRow)}
        {more.length > 0 && (
          <NodeFold
            open={advanced}
            label={t(`${K}.more`)}
            onToggle={() => useSheetStore.getState().setAdvanced(id, !advanced)}
          />
        )}
        {advanced && more.map(inputRow)}
        {removed && (
          <WireNotice text={t('tools.bitsmixer.nodes.template.wiresRemoved', { count: removed })} />
        )}
        <SendRow node={node} />
        <ResultStrip
          ref={anchors.get(FILE_OUT) as React.Ref<HTMLDivElement>}
          nodeId={id}
          type="bytes"
          name={t(`${K}.outputs.out`)}
          {...(values?.body ? {} : { idleText: t(`${K}.${values ? 'tooLarge' : 'noReply'}`) })}
        />
        {outputs
          .filter(port => port.id !== FILE_OUT)
          .map(port => (
            <div
              key={port.id}
              ref={anchors.get(port.id) as React.Ref<HTMLDivElement>}
              className={styles.output}
              data-bm-result-node={id}
              data-bm-result-port={port.id}
            >
              <span className={nodeStyles.stripName}>{portLabel(node, port)}</span>
              <span className={styles.outputValue}>{kept && partText(port.id, kept)}</span>
            </div>
          ))}
      </div>
    </BmNodeFrame>
  );
}

export const RequestNode = memo(RequestNodeComponent);
