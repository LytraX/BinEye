import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { reportTextViewId } from '@shared/tools/bitsmixer/projection/report-view-options';
import { HexMonitorView } from '../nodes/hex-monitor-node';
import { TextMonitorView } from '../nodes/text-monitor-node';
import { TreeMonitorView } from '../nodes/tree-monitor-node/tree-monitor-view';
import { EntropyMonitorView } from '../entropy/entropy-monitor-node';
import { ImageMonitorView } from '../image/image-monitor-node';
import { setReportOption } from './report-editor';
import type { ReportElement } from '@shared/tools/bitsmixer/report/render';
import type { ImageZoom } from '@shared/tools/bitsmixer/projection/sheet';
import styles from './report.module.scss';
import { ownerWindowOf } from '@ui/owner-window';

const noPins: [] = [];

interface Props {
  node: string;
  monitor: NonNullable<ReportElement['monitor']>;
  preview: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
  panel: 'node' | 'sidebar';
}

/** A slot's own values: the occurrence and its settings, not the report's text around it */
function sameSlot(a: Props, b: Props): boolean {
  return (
    a.node === b.node &&
    a.preview === b.preview &&
    a.readOnly === b.readOnly &&
    a.panel === b.panel &&
    a.monitor.id === b.monitor.id &&
    a.monitor.token.raw === b.monitor.token.raw &&
    JSON.stringify(a.monitor.settings) === JSON.stringify(b.monitor.settings)
  );
}

export const ReportSlotView = memo(function ReportSlotView({
  node,
  monitor,
  preview,
  readOnly,
  panel,
}: Props) {
  const { id, token } = monitor;
  const settingsKey = JSON.stringify(monitor.settings);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the settings' values
  const settings = useMemo(() => monitor.settings, [settingsKey]);
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const shown = (visible: boolean) => {
      setVisible(visible);
      if (visible) setMounted(true);
    };
    // The frame's own window: drawn in another window, it lays out and scrolls there
    const win = ownerWindowOf(element);
    const intersection =
      typeof win.IntersectionObserver === 'undefined'
        ? null
        : new win.IntersectionObserver(
            ([entry]) => shown(entry.isIntersecting && entry.intersectionRatio > 0),
            { root: preview.current }
          );
    if (intersection) intersection.observe(element);
    else shown(true);
    const measure = () => setWidth(element.clientWidth);
    const resize =
      typeof win.ResizeObserver === 'undefined' ? null : new win.ResizeObserver(measure);
    resize?.observe(element);
    measure();
    return () => {
      intersection?.disconnect();
      resize?.disconnect();
    };
  }, [preview]);

  const height = settings.height;
  const size = useMemo(
    () => ({ width: Math.max(1, width), height, resizing: false }),
    [width, height]
  );
  const input = useMemo(() => ({ node, port: reportPortId(token.name) }), [node, token.name]);
  // The occurrence as last drawn: what a change in the view's bar rewrites
  const occurrence = useRef(token);
  useLayoutEffect(() => {
    occurrence.current = token;
  });
  const set = useCallback(
    (change: { encoding?: string; mode?: string; blockSize?: number; zoom?: ImageZoom }) => {
      if (readOnly) return;
      const write = (key: string, value: string) =>
        setReportOption(node, occurrence.current, key, value);
      if (change.encoding) write('encoding', change.encoding);
      if (change.mode) write('mode', change.mode);
      if (change.blockSize) write('block', String(change.blockSize));
      if (change.zoom) write('zoom', String(change.zoom));
    },
    [node, readOnly]
  );
  const viewSettings = useMemo(
    () => ({ value: settings, readOnly, set }),
    [settings, readOnly, set]
  );
  const view = useMemo(() => {
    const frameProps = { id, x: 0, y: 0, width, height };
    switch (settings.view) {
      case 'hex':
        return { kind: 'hex' as const, node: { ...frameProps, kind: 'monitor.hex' as const } };
      case 'text':
        return {
          kind: 'text' as const,
          node: {
            ...frameProps,
            id: reportTextViewId(id, panel),
            kind: 'monitor.text' as const,
            encoding: settings.encoding,
          },
        };
      case 'tree':
        return {
          kind: 'tree' as const,
          node: { ...frameProps, kind: 'monitor.tree' as const, pins: noPins },
        };
      case 'entropy':
        return {
          kind: 'entropy' as const,
          node: { ...frameProps, kind: 'monitor.entropy' as const, ...settings },
        };
      case 'image':
        return {
          kind: 'image' as const,
          node: { ...frameProps, kind: 'monitor.image' as const, zoom: settings.zoom },
        };
    }
  }, [id, panel, width, height, settings]);

  function draw() {
    if (!mounted || !view) return null;
    const props = { size, place: 'slot' as const, input, visible };
    switch (view.kind) {
      case 'hex':
        return <HexMonitorView {...props} node={view.node} />;
      case 'text':
        return <TextMonitorView {...props} node={view.node} settings={viewSettings} />;
      case 'tree':
        return <TreeMonitorView {...props} node={view.node} />;
      case 'entropy':
        return <EntropyMonitorView {...props} node={view.node} settings={viewSettings} />;
      case 'image':
        return <ImageMonitorView {...props} node={view.node} settings={viewSettings} />;
    }
  }

  return (
    <div
      ref={frame}
      className={styles.slotView}
      data-bm-report-view={settings.view}
      style={{ height }}
    >
      {draw()}
    </div>
  );
}, sameSlot);
