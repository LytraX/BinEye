import React, {
  createRef,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { LuImages } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import {
  REPORT_HTML,
  reportMarkdown,
  reportPortId,
} from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportImage, ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { SLOT_SYNTAXES, slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import { formatSize } from '@/bitsmixer/utils/format';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { DIFF_MONITOR_MIN_SIZE } from '@/bitsmixer/stores/node-sizes';
import { ChoiceChip } from '../check/choice-chip';
import { BmNodeFrame, type BmNodeProps } from '../nodes/bm-node-frame';
import { MonitorCopyButton, useMonitorCopy } from '../nodes/monitor-copy-button';
import { monitorHeader } from '../nodes/monitor-header';
import { CornerHandle, type MonitorViewProps } from '../nodes/monitor-view';
import { portGlyph } from '../nodes/node-ports';
import { useCornerResize } from '../nodes/use-corner-resize';
import { MonitorSaveButton } from '../save/monitor-save-button';
import { saveMonitorText, settleSave, useMonitorTexts } from '../save/save-monitor';
import nodeStyles from '../nodes/bm-node.module.scss';
import { ReportEditor } from './report-editor';
import { reportHtml, reportMarkdownExport, reportReadingStyles } from './report-export';
import { useReportOutput } from './report-output';
import { removeReportImage, ReportPreview, storeReportImage } from './report-preview';
import { renderReport, type ReportValue, type ReportValues } from './report-render';
import { reportImageKey, useReportSlot, useStoredReportImage } from './report-values';
import styles from './report.module.scss';

const K = 'tools.bitsmixer.nodes.report';
const MODES = ['edit', 'split', 'preview'] as const;
const empty: ReportValues = new Map();
const useSlotValues = create<{ reports: ReadonlyMap<string, ReportValues> }>(() => ({
  reports: new Map(),
}));

function slotValue(report: string, name: string, value: ReportValue | undefined) {
  useSlotValues.setState(state => {
    const previous = state.reports.get(report);
    if (previous?.get(name) === value) return state;
    const next = new Map(previous);
    if (value) next.set(name, value);
    else next.delete(name);
    const reports = new Map(state.reports);
    if (next.size) reports.set(report, next);
    else reports.delete(report);
    return { reports };
  });
}

function ReportSlotReader({ report, id, name }: { report: string; id: string; name: string }) {
  const value = useReportSlot(id, name);
  useReportValue(report, name, value);
  return null;
}

function useReportValue(report: string, name: string, value: ReportValue | undefined) {
  useLayoutEffect(() => slotValue(report, name, value), [report, name, value]);
  useLayoutEffect(() => () => slotValue(report, name, undefined), [report, name]);
}

function ReportImageReader({
  report,
  id,
  image,
}: {
  report: string;
  id: string;
  image: ReportImage;
}) {
  const value = useStoredReportImage(id, image);
  useReportValue(report, reportImageKey(image.source), value);
  return null;
}

function SlotSettings({
  names,
  node,
  anchors,
}: {
  names: string[];
  node: ReportNode;
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t } = useTranslation();
  return (
    <div className={anchors ? styles.portRail : styles.slotBar} aria-label={t(`${K}.slots`)}>
      {names.map(name => (
        <div
          key={name}
          ref={anchors?.get(reportPortId(name)) as React.Ref<HTMLDivElement> | undefined}
          className={styles.slotSetting}
        >
          <ChoiceChip
            label={name}
            tone="quiet"
            current={node.slots.find(slot => slot.name === name)?.view ?? 'auto'}
            data="report-slot"
            choices={[{ value: 'auto', label: t(`${K}.auto`) }]}
            onPick={() => undefined}
          />
        </div>
      ))}
    </div>
  );
}

function StoredImages({ node, readOnly }: { node: ReportNode; readOnly: boolean }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const replacing = useRef('');
  return (
    <>
      <button
        type="button"
        className={nodeStyles.monitorIcon}
        aria-label={t(`${K}.images`)}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        data-bm-report-images
        onClick={event => setAnchor(event.currentTarget)}
      >
        <LuImages />
        <HoverHint hint={() => t(`${K}.images`)} />
      </button>
      {anchor && (
        <ContextMenu anchorEl={anchor} triggerEl={anchor} open onClose={() => setAnchor(null)}>
          {node.images.length ? (
            node.images.map(({ url, size }) => (
              <ContextMenu.Item key={url} label={url} detail={formatSize(size)}>
                <ContextMenu.Item
                  label={t(`${K}.replace`)}
                  disabled={readOnly}
                  onAction={() => {
                    replacing.current = url;
                    picker.current?.click();
                    setAnchor(null);
                  }}
                />
                <ContextMenu.Item
                  label={t(`${K}.remove`)}
                  disabled={readOnly}
                  onAction={() => {
                    removeReportImage(node.id, url);
                    setAnchor(null);
                  }}
                />
              </ContextMenu.Item>
            ))
          ) : (
            <ContextMenu.Item label={t(`${K}.noImages`)} disabled />
          )}
        </ContextMenu>
      )}
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file && replacing.current) void storeReportImage(node.id, replacing.current, file);
          event.currentTarget.value = '';
        }}
      />
    </>
  );
}

function monitorText(name: string, text: () => string) {
  return { name, pieces: () => [new TextEncoder().encode(text())] };
}

export function ReportMonitorView({
  node,
  size,
  place,
  corner,
  anchors,
}: MonitorViewProps<ReportNode> & { anchors?: Map<string, React.RefObject<HTMLElement | null>> }) {
  const { t } = useTranslation();
  const loads = useSheetStore(s => s.loads);
  const readOnly = useOpenChain(s => {
    const level = s.levels.at(-1);
    return !!level && isBuiltInChainId(level.chain.id);
  });
  const report = `${loads}/${node.id}`;
  const area = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const view = useRef({});
  const values = useSlotValues(s => s.reports.get(report) ?? empty);
  const { names } = reportMarkdown(node);
  const parts = useMemo(() => {
    const stored = new Map(
      node.images.flatMap(image => {
        const value = values.get(reportImageKey(image.source));
        return value ? [[image.source, value] as const] : [];
      })
    );
    return renderReport(node, values, stored);
  }, [node, values]);
  const html = useMemo(() => reportHtml(parts), [parts]);
  const htmlSave = useMemo(() => monitorText('Report.html', () => html), [html]);
  const copy = useMonitorCopy({ read: () => Promise.resolve(node.text) });
  const mode = node.mode;
  const setMode = (mode: ReportMode) => useSheetStore.getState().editReport(node.id, { mode });
  useLayoutEffect(() => {
    if (place === 'node') useReportOutput.getState().publish(loads, node.id, html);
  }, [loads, node.id, place, html]);
  useEffect(() => {
    const holder = view.current;
    return () => useMonitorTexts.getState().release(node.id, holder);
  }, [node.id]);
  useLayoutEffect(
    () => useMonitorTexts.getState().hold(node.id, view.current, htmlSave),
    [node.id, htmlSave]
  );
  return (
    <div
      className={styles.report}
      style={{ height: size.height }}
      data-bm-report={node.id}
      data-bm-report-mode={mode}
      data-bm-report-place={place}
      onMouseDown={event => event.stopPropagation()}
    >
      {place === 'node' &&
        names.map(name => <ReportSlotReader key={name} report={report} id={node.id} name={name} />)}
      {place === 'node' &&
        node.images.map(image => (
          <ReportImageReader key={image.source} report={report} id={node.id} image={image} />
        ))}
      <style>{reportReadingStyles}</style>
      <div className={`${nodeStyles.monitorBar} ${styles.bar}`}>
        <ChoiceChip
          label={t(`${K}.modes.${mode}`)}
          current={mode}
          choices={MODES.map(value => ({
            value,
            label: t(`${K}.modes.${value}`),
          }))}
          onPick={setMode}
          data="report-mode"
          disabled={readOnly}
        />
        <ChoiceChip
          label={slotWord('…', node.syntax)}
          current={node.syntax}
          choices={SLOT_SYNTAXES.map(value => ({
            value,
            label: slotWord('…', value) + (value === 'shell' ? ' $…' : ''),
          }))}
          onPick={syntax => useSheetStore.getState().editReport(node.id, { syntax })}
          ariaLabel={t(`${K}.syntax`)}
          data="report-syntax"
          tone="quiet"
          disabled={readOnly}
        />
        <div className={styles.actions}>
          <StoredImages node={node} readOnly={readOnly} />
          <MonitorCopyButton copy={copy} kind="report" />
          <MonitorSaveButton
            node={node.id}
            formats={[
              { label: t(`${K}.saveHtml`), save: () => settleSave(saveMonitorText(htmlSave)) },
              {
                label: t(`${K}.saveMarkdown`),
                save: () =>
                  settleSave(
                    saveMonitorText(monitorText('Report.md', () => reportMarkdownExport(parts)))
                  ),
              },
            ]}
          />
        </div>
        {anchors && (
          <span
            ref={anchors.get(REPORT_HTML) as React.Ref<HTMLSpanElement>}
            className={styles.output}
          >
            html
          </span>
        )}
      </div>
      {place === 'sidebar' && !!names.length && <SlotSettings names={names} node={node} />}
      <div className={styles.content}>
        {anchors && !!names.length && <SlotSettings names={names} node={node} anchors={anchors} />}
        <div className={styles.panes} data-mode={mode}>
          {mode !== 'preview' && (
            <ReportEditor node={node} area={area} preview={preview} readOnly={readOnly} />
          )}
          {mode !== 'edit' && <ReportPreview node={node.id} parts={parts} preview={preview} />}
        </div>
      </div>
      {corner}
    </div>
  );
}

function ReportMonitorComponent(props: BmNodeProps<ReportNode>) {
  const { node } = props;
  const { t } = useTranslation();
  const size = useCornerResize(node.id, node, DIFF_MONITOR_MIN_SIZE);
  const { names } = reportMarkdown(node);
  const portsKey = names.join(' ');
  const { anchors, definitions } = useMemo(() => {
    const inputs = portsKey ? portsKey.split(' ').map(reportPortId) : [];
    const definitions: ConnectionPointDefinition[] = inputs.map((id, i) => ({
      id,
      type: 'receiver',
      x: 0,
      y: (i + 1) / (inputs.length + 1),
      dataType: 'any',
      positionMode: 'anchor',
      anchorId: id,
      anchorVerticalAlign: 'center',
      glyph: 'circle',
    }));
    definitions.push({
      id: REPORT_HTML,
      type: 'transmitter',
      x: 1,
      y: 0.1,
      dataType: 'text',
      positionMode: 'anchor',
      anchorId: REPORT_HTML,
      anchorVerticalAlign: 'center',
      ...portGlyph('text'),
    });
    const anchors = new Map([...inputs, REPORT_HTML].map(id => [id, createRef<HTMLElement>()]));
    return { anchors, definitions };
  }, [portsKey]);
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t(`${K}.viewOnly`))}
      width={size.width}
      connectionDefinitions={definitions}
      anchorRefs={anchors}
      menu
    >
      <ReportMonitorView
        node={node}
        place="node"
        size={size}
        anchors={anchors}
        corner={<CornerHandle title={t(`${K}.resize`)} onMouseDown={size.onResizeDown} />}
      />
    </BmNodeFrame>
  );
}

export const ReportMonitorNode = memo(ReportMonitorComponent);
