import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { reportTextViewId } from '@shared/tools/bitsmixer/projection/report-view-options';
import { HexMonitorView } from '../nodes/hex-monitor-node';
import { TextMonitorView } from '../nodes/text-monitor-node';
import { TreeMonitorView } from '../nodes/tree-monitor-node';
import { EntropyMonitorView } from '../entropy/entropy-monitor-node';
import { ImageMonitorView } from '../image/image-monitor-node';
import { setReportOption } from './report-editor';
import type { ReportElement } from './report-render';
import styles from './report.module.scss';

const noPins: [] = [];

export const ReportSlotView = memo(function ReportSlotView({
  node,
  monitor,
  preview,
  readOnly,
  panel,
}: {
  node: string;
  monitor: NonNullable<ReportElement['monitor']>;
  preview: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
  panel: 'node' | 'sidebar';
}) {
  const { id, token, settings } = monitor;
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
    const intersection =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            ([entry]) => shown(entry.isIntersecting && entry.intersectionRatio > 0),
            { root: preview.current }
          );
    if (intersection) intersection.observe(element);
    else shown(true);
    const measure = () => setWidth(element.clientWidth);
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(element);
    measure();
    return () => {
      intersection?.disconnect();
      resize?.disconnect();
    };
  }, [preview]);

  const height = settings.height;
  const frameProps = { id, x: 0, y: 0, width, height };
  const props = {
    size: { width: Math.max(1, width), height, resizing: false },
    place: 'slot' as const,
    input: { node, port: reportPortId(token.name) },
    visible,
  };
  const change = (key: string, value: string) => {
    if (!readOnly) setReportOption(node, token, key, value);
  };

  function draw() {
    if (!mounted) return null;
    switch (settings.view) {
      case 'hex':
        return <HexMonitorView {...props} node={{ ...frameProps, kind: 'monitor.hex' }} />;
      case 'text':
        return (
          <TextMonitorView
            {...props}
            node={{
              ...frameProps,
              id: reportTextViewId(id, panel),
              kind: 'monitor.text',
              encoding: settings.encoding,
            }}
            settings={{
              value: settings,
              readOnly,
              set: ({ encoding }) => encoding && change('encoding', encoding),
            }}
          />
        );
      case 'tree':
        return (
          <TreeMonitorView
            {...props}
            node={{ ...frameProps, kind: 'monitor.tree', pins: noPins }}
          />
        );
      case 'entropy':
        return (
          <EntropyMonitorView
            {...props}
            node={{ ...frameProps, kind: 'monitor.entropy', ...settings }}
            settings={{
              value: settings,
              readOnly,
              set: ({ mode, blockSize }) => {
                if (mode) change('mode', mode);
                if (blockSize) change('block', String(blockSize));
              },
            }}
          />
        );
      case 'image':
        return (
          <ImageMonitorView
            {...props}
            node={{ ...frameProps, kind: 'monitor.image', zoom: settings.zoom }}
            settings={{
              value: settings,
              readOnly,
              set: ({ zoom }) => zoom && change('zoom', String(zoom)),
            }}
          />
        );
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
});
