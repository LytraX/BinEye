import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { useTranslation } from 'react-i18next';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Popover } from '@ui/popover/popover';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { MONITOR_IN, type SaveMonitorNode } from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { CHECK_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { monitorHeader } from '@/bitsmixer/features/nodes/monitor-header';
import { MonitorSizeChip } from '@/bitsmixer/features/nodes/monitor-size-chip';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { imageText } from '@shared/tools/bitsmixer/image-text';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { useMonitorInput } from '@/bitsmixer/features/nodes/monitor-view';
import { listValue, useListFacts } from '@/bitsmixer/features/lists/use-list';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { savesList } from './save-list';
import { saveFolderHost } from './save-folder-host';
import { isList } from '@shared/tools/bitsmixer/list-types';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { documents } from '@/bitsmixer/features/document/document';
import { onEvent } from '@/bitsmixer/features/document/vscode-host';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { formatSize } from '@shared/utils/format-size';
import { useMonitorSaveBlocked } from './monitor-save-button';
import { saveNodeHost } from './save-node-host';
import { SaveNodeModel } from './save-node-model';
import styles from './save-node.module.scss';

const INPUT: ConnectionPointDefinition[] = [
  {
    id: MONITOR_IN,
    type: 'receiver',
    x: 0,
    y: 0.3,
    dataType: 'bytes',
    glyph: 'square',
    description: { key: 'tools.bitsmixer.nodes.save.input' },
    positionMode: 'anchor',
    anchorId: MONITOR_IN,
    anchorVerticalAlign: 'center',
  },
];

const K = 'tools.bitsmixer.nodes.save';

function SaveNodeComponent(props: BmNodeProps<SaveMonitorNode>) {
  const { node } = props;
  const { t, i18n } = useTranslation();
  useDocStore(s => s.docId);
  useDocStore(s => s.path);
  useDocStore(s => s.lastWrite);
  useSheetStore(s => s.loads);
  const docBusy = useDocStore(s => s.busy);
  const { type: wiredType, endNode, sourcePort } = useMonitorInput(node.id);
  const folder = savesList(wiredType);
  const key = folder ? `${K}.folder` : K;
  const { doc, path, slot, file } = documents.saveNodeScope();
  const model = useMemo(
    () =>
      new SaveNodeModel(
        (folder ? saveFolderHost : saveNodeHost)(node.id, node.name, { doc, path, slot, file })
      ),
    [folder, node.id, node.name, doc, path, slot, file]
  );
  const state = useSnapshot(model.subscribe, model.snapshot);
  const blocked = useMonitorSaveBlocked(node.id);
  const { value } = useWiredSource(node.id, MONITOR_IN);
  const isImage = wiredType === 'image';
  const image = useImageFacts(endNode, sourcePort, isImage && !blocked);
  const listRefused =
    !folder && wiredType !== undefined && isList(wiredType) ? t(`${K}.list`) : null;
  const list = useListFacts(endNode ?? '', sourcePort, folder && !!endNode && !blocked);
  const valueKey = useValueKey(endNode ?? '');
  const listCount =
    list.state === 'value' && list.facts.of === listValue(endNode ?? '', sourcePort, valueKey)
      ? list.facts.info.count
      : null;
  const listIssue =
    folder && !blocked
      ? listCount === 0
        ? t(`${K}.folder.emptyList`)
        : listCount === null
          ? t(
              list.state === 'error'
                ? 'tools.bitsmixer.nodes.menu.save.failedHint'
                : `${K}.folder.readingList`
            )
          : null
      : null;
  const sizeText = isImage
    ? image && imageText(image)
    : folder
      ? listCount === null
        ? null
        : t(`${K}.folder.count`, { count: listCount })
      : !blocked && !listRefused && value
        ? value.size !== null
          ? formatSize(value.size)
          : value.known > 0
            ? t('tools.bitsmixer.nodes.hex.sizeSoFar', { size: formatSize(value.known) })
            : null
        : null;
  const noValue =
    listRefused ??
    listIssue ??
    (blocked ? t(`tools.bitsmixer.nodes.menu.save.${blocked}Hint`) : null);
  const busyReason = state.busy ? t(`${K}.${state.busy}`) : undefined;
  const restricted = state.kind === 'restricted' ? t(`${K}.restricted`) : undefined;
  const unsupported = state.kind === 'unsupported' ? t(`${K}.folder.unsupported`) : undefined;
  const choose = () => void model.choose();
  const write = () => void model.write(noValue);
  const ready = state.kind === 'ready';
  const download = state.kind === 'download';
  const offer = state.kind === 'offer' ? state.file.name : null;
  const destination = ready ? state.file : null;
  const [detailAt, setDetailAt] = useState<HTMLButtonElement | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const anchorRefs = useMemo(() => new Map([[MONITOR_IN, row]]), []);

  useEffect(() => {
    if (docBusy || !doc) return;
    const refresh = () => void model.refresh();
    refresh();
    window.addEventListener('focus', refresh);
    const off = onEvent(event => {
      if (event.event === 'trust' || event.event === 'focus') refresh();
    });
    return () => {
      off();
      window.removeEventListener('focus', refresh);
    };
  }, [model, docBusy, doc]);

  const barLabel = ready ? null : (busyReason ?? t(`${key}.state.${state.kind}`));
  const status =
    listRefused ??
    (ready ? busyReason : undefined) ??
    state.failure ??
    (listCount === 0 ? listIssue : null) ??
    unsupported ??
    restricted ??
    (state.corrupt && !ready ? t(`${K}.corrupt`) : undefined) ??
    (state.written?.count !== undefined
      ? t(`${K}.folder.written`, {
          count: state.written.count,
          size: formatSize(state.written.size),
          time: state.written.time.toLocaleTimeString(i18n.language),
        }) +
        (state.written.remaining
          ? `. ${t(`${K}.folder.left`, { count: state.written.remaining })}`
          : '')
      : state.written
        ? t(`${K}.written`, {
            size: formatSize(state.written.size),
            time: state.written.time.toLocaleTimeString(i18n.language),
          })
        : offer
          ? t(`${key}.offer`, { name: offer })
          : download
            ? t(`${K}.download`)
            : null);

  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t(`${K}.description`))}
      width={CHECK_MONITOR_MIN_SIZE.width}
      connectionDefinitions={INPUT}
      anchorRefs={anchorRefs}
      saveDestination={{
        folder,
        choice: download || unsupported ? null : ready ? 'another' : 'new',
        reason:
          restricted ?? busyReason ?? (state.kind === 'loading' ? t(`${key}.loading`) : undefined),
        choose,
        forget: ready ? () => void model.forget() : undefined,
      }}
    >
      <div className={nodeStyles.body} data-bm-save-node={node.id}>
        <div
          ref={row}
          data-node-canvas-port-row
          className={`${nodeStyles.monitorBar} ${nodeStyles.parameterRowPadding} ${styles.bar}`}
        >
          {sizeText !== null && <MonitorSizeChip>{sizeText}</MonitorSizeChip>}
          {destination ? (
            <button
              type="button"
              className={`${nodeStyles.monitorAt} ${styles.file}`}
              onMouseDown={e => e.stopPropagation()}
              aria-expanded={!!detailAt}
              onClick={e => setDetailAt(detailAt ? null : e.currentTarget)}
            >
              {destination.name}
              <HoverHint kind="help" hint={() => t(`${key}.fileDetails`)} />
            </button>
          ) : (
            <span className={nodeStyles.monitorAt}>{barLabel}</span>
          )}
          <span className={nodeStyles.monitorTools} data-monitor-tools>
            {offer && (
              <NodeActionButton
                disabledReason={busyReason}
                onClick={() => void model.adopt()}
                data-bm-save-node-action="adopt"
              >
                {t(`${K}.adopt`)}
              </NodeActionButton>
            )}
            {!ready && !download && !unsupported && state.kind !== 'loading' && (
              <NodeActionButton
                disabledReason={busyReason ?? restricted}
                onClick={choose}
                data-bm-save-node-action="choose"
              >
                {t(`${key}.choose`)}
              </NodeActionButton>
            )}
            {(ready || download || restricted || unsupported) && (
              <NodeActionButton
                disabledReason={busyReason ?? restricted ?? unsupported ?? noValue}
                onClick={write}
                data-bm-save-node-action="write"
              >
                {t(`${K}.write`)}
              </NodeActionButton>
            )}
          </span>
        </div>
        <div
          role="status"
          className={
            status ? `${nodeStyles.parameterRowPadding} ${styles.status}` : styles.announcement
          }
        >
          {status ?? busyReason}
        </div>
      </div>
      {destination && detailAt && (
        <Popover
          open
          anchorEl={detailAt}
          placement="bottom-start"
          onDismiss={() => setDetailAt(null)}
          className={styles.popover}
        >
          <ClickAwayListener onClickAway={() => setDetailAt(null)}>
            <div
              className={styles.path}
              tabIndex={0}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  detailAt.focus();
                  setDetailAt(null);
                }
              }}
            >
              {destination.path ?? t(`${key}.browserPath`)}
            </div>
          </ClickAwayListener>
        </Popover>
      )}
    </BmNodeFrame>
  );
}

export const SaveNode = memo(SaveNodeComponent);
