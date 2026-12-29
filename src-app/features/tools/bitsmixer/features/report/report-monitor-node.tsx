import React, {
  createRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { LuImages } from 'react-icons/lu';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import {
  REPORT_HTML,
  reportMarkdown,
  reportPortId,
} from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { SLOT_SYNTAXES, slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import { formatSize } from '@shared/utils/format-size';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { DIFF_MONITOR_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { ChoiceChip } from '../check/choice-chip';
import { BmNodeFrame, type BmNodeProps } from '../nodes/bm-node-frame';
import { MonitorCopyButton, useMonitorCopy } from '../nodes/monitor-copy-button';
import { monitorHeader } from '../nodes/monitor-header';
import { CornerHandle, useKeptPlace, type MonitorViewProps } from '../nodes/monitor-view';
import { portGlyph } from '../nodes/port-glyph';
import { useCornerResize } from '../nodes/use-corner-resize';
import { MonitorSaveButton } from '../save/monitor-save-button';
import { suggestedName } from '@shared/tools/bitsmixer/save-name';
import { saveMonitorText, settleSave, useMonitorTexts } from '../save/save-monitor';
import nodeStyles from '../nodes/bm-node.module.scss';
import { jumpToReportSlot, ReportEditor } from './report-editor';
import {
  colouredReportParts,
  reportHtml,
  reportMarkdownExport,
  reportReadingStyles,
} from '@shared/tools/bitsmixer/report/export';
import { loadReportHighlighter } from '@shared/tools/bitsmixer/report/highlight';
import { useReportHighlighter } from './use-report-highlighter';
import { useRuntimeReport, useStaleViews, viewSignature } from '@/bitsmixer/engine/report-runtime';
import { putReportBack, reportPlace } from './report-place';
import { removeReportImage, ReportPreview, storeReportImage } from './report-preview';
import {
  renderReport,
  reportAwaitsHighlight,
  type ReportRenderCache,
} from '@shared/tools/bitsmixer/report/render';
import styles from './report.module.scss';
import { ownerWindowOf } from '@ui/owner-window';
import { exportSignature } from '@shared/utils/export-signature';

const K = 'tools.bitsmixer.nodes.report';
const MODES = ['edit', 'split', 'preview'] as const;
function SlotSettings({
  names,
  jump,
  anchors,
}: {
  names: string[];
  jump: (name: string) => void;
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
          <button
            type="button"
            className={styles.slotJump}
            data-bm-report-slot={name}
            onClick={() => jump(name)}
          >
            {name}
          </button>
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
        <HoverHint kind="help" hint={() => t(`${K}.images`)} />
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
  settings,
  viewKey,
}: MonitorViewProps<ReportNode, { mode: ReportMode }> & {
  anchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t } = useTranslation();
  const readOnly = useOpenChain(s => {
    const level = s.levels.at(-1);
    return !!level && isBuiltInChainId(level.chain.id);
  });
  const area = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const view = useRef({});
  useKeptPlace(
    viewKey,
    () => reportPlace(area.current, preview.current),
    kept => putReportBack(kept, area.current, preview.current)
  );
  const load = useSheetStore(s => s.loads);
  const { values, images, views } = useRuntimeReport(node.id, load);
  const cache = useRef<ReportRenderCache>({});
  const { names } = reportMarkdown(node);
  const signature = useMemo(() => viewSignature(node), [node]);
  const staleViews = useStaleViews(node.id, load, signature);
  const stored = useMemo(
    () =>
      new Map(
        node.images.flatMap(image => {
          const value = images.get(image.url);
          return value ? [[image.source, value] as const] : [];
        })
      ),
    [node.images, images]
  );
  const highlighter = useReportHighlighter();
  const parts = useMemo(
    () => renderReport(node, values, stored, cache.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its arrival colours the blocks
    [node, values, stored, highlighter]
  );
  useEffect(() => {
    if (reportAwaitsHighlight(parts)) void loadReportHighlighter();
  }, [parts]);
  const latestExport = useRef({ node, values, stored, views });
  useLayoutEffect(() => {
    latestExport.current = { node, values, stored, views };
  }, [node, values, stored, views]);
  const exportParts = useCallback(() => {
    const { node, values, stored, views } = latestExport.current;
    return renderReport(node, values, stored, undefined, views);
  }, []);
  const given = givenName(node);
  const saveName = (extension: string) => suggestedName(given, t(`${K}.title`), extension);
  const htmlName = saveName('.html');
  const htmlSave = useMemo(
    () => ({
      name: htmlName,
      pieces: async function* () {
        yield new TextEncoder().encode(
          reportHtml(await colouredReportParts(exportParts), exportSignature('bitsmixer'))
        );
      },
    }),
    [exportParts, htmlName]
  );
  const waiting =
    staleViews ||
    [...values.values(), ...images.values(), ...views.values()].some(
      value => value.kind === 'waiting'
    );
  const copy = useMonitorCopy({ read: () => Promise.resolve(node.text) });
  // The mode is how this place looks at the Report: the canvas keeps the node's
  const mode = settings?.value.mode ?? node.mode;
  const setMode = (mode: ReportMode) =>
    settings ? settings.set({ mode }) : useSheetStore.getState().editReport(node.id, { mode });
  const jump = (name: string) => {
    if (mode === 'preview') setMode('split');
    ownerWindowOf(area.current ?? preview.current).requestAnimationFrame(() => {
      if (area.current) jumpToReportSlot(node, area.current, name);
    });
  };
  useEffect(() => {
    const holder = view.current;
    return () => useMonitorTexts.getState().release(node.id, holder);
  }, [node.id]);
  useLayoutEffect(() => {
    const texts = useMonitorTexts.getState();
    if (waiting) texts.release(node.id, view.current);
    else texts.hold(node.id, view.current, htmlSave);
  }, [node.id, htmlSave, waiting]);
  return (
    <div
      className={styles.report}
      style={{ height: size.height }}
      data-bm-report={node.id}
      data-bm-report-mode={mode}
      data-bm-report-place={place}
      onMouseDown={event => event.stopPropagation()}
    >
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
          disabled={settings ? settings.readOnly : readOnly}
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
              {
                label: t(`${K}.saveHtml`),
                disabled: waiting,
                save: () => settleSave(saveMonitorText(htmlSave)),
              },
              {
                label: t(`${K}.saveMarkdown`),
                disabled: waiting,
                save: () =>
                  settleSave(
                    saveMonitorText(
                      monitorText(saveName('.md'), () =>
                        reportMarkdownExport(exportParts(), exportSignature('bitsmixer'))
                      )
                    )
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
            {t(`${K}.outputs.html`)}
          </span>
        )}
      </div>
      {place === 'sidebar' && !!names.length && <SlotSettings names={names} jump={jump} />}
      <div className={styles.content}>
        {anchors && !!names.length && <SlotSettings names={names} jump={jump} anchors={anchors} />}
        <div className={styles.panes} data-mode={mode}>
          {mode !== 'preview' && (
            <ReportEditor
              node={node}
              area={area}
              preview={preview}
              readOnly={readOnly}
              values={values}
            />
          )}
          {mode !== 'edit' && (
            <ReportPreview
              node={node.id}
              parts={parts}
              preview={preview}
              readOnly={readOnly}
              panel={place === 'sidebar' ? place : 'node'}
            />
          )}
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
