import { createElement, memo, useCallback, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { showSnack } from '@shared/ui/snack';
import { openExternalLink } from '@ui/markdown-links';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { adoptScratch, dropScratch, isOpen, scratchSource } from '@/bitsmixer/stores/open-chain';
import { bytesToHex } from '@shared/utils/hex';
import { documents } from '../document/document';
import { droppedFiles } from '../sheets/bitsmixer-sheet/file-drop';
import { reportErrorText } from '@shared/tools/bitsmixer/report/errors';
import { embedReportImage } from './report-embed';
import { reportCodeTheme } from '@shared/tools/bitsmixer/report/palette';
import type { ReportPart } from '@shared/tools/bitsmixer/report/render';
import { ReportSlotView } from './report-slot-view';
import styles from './report.module.scss';

const pending = new Map<string, symbol>();

export async function storeReportImage(node: string, url: string, file?: Blob): Promise<void> {
  const { loads } = useSheetStore.getState();
  const key = JSON.stringify([loads, node, url]);
  const request = Symbol();
  pending.set(key, request);
  try {
    const bytes = await embedReportImage(url, file);
    const sheet = useSheetStore.getState();
    const target = sheet.nodes.find(n => n.id === node);
    if (sheet.loads !== loads || target?.kind !== 'monitor.report' || pending.get(key) !== request)
      return;
    const sources = useSourceStore.getState();
    const scoped = isOpen();
    const source = scoped ? scratchSource() : sources.newId();
    if (scoped) {
      const hex = bytesToHex(bytes);
      sources.put(source, {
        ref: {
          id: source,
          kind: 'data',
          kindVersion: 1,
          mode: 'inline',
          form: 'hex',
          value: hex,
          name: url,
        },
        state: 'ready',
        size: bytes.length,
        value: { hex },
      });
    } else sources.put(source, documents.embedBytes(source, url, bytes));
    const images = target.images.filter(current => current.url !== url);
    const changed = sheet.editReport(node, {
      images: [...images, { url, source, size: bytes.length }],
    });
    if (scoped) {
      const current = useSheetStore.getState().nodes.find(item => item.id === node);
      if (
        changed &&
        current?.kind === 'monitor.report' &&
        current.images.some(image => image.source === source)
      )
        adoptScratch(source);
      else dropScratch(source);
    } else if (!changed) sources.remove(source);
  } catch (error) {
    if (useSheetStore.getState().loads === loads && pending.get(key) === request) {
      showSnack(reportErrorText(error), { variant: 'error' });
    }
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
}

export function removeReportImage(node: string, url: string): void {
  const sheet = useSheetStore.getState();
  pending.delete(JSON.stringify([sheet.loads, node, url]));
  const target = sheet.nodes.find(n => n.id === node);
  if (target?.kind === 'monitor.report')
    sheet.editReport(node, { images: target.images.filter(image => image.url !== url) });
}

const PreviewBlock = memo(function PreviewBlock({
  part,
  draw,
}: {
  part: ReportPart;
  draw: (part: ReportPart, key: number) => ReactNode;
}) {
  return draw(part, 0);
});

function ScrollBlock({
  tag,
  height,
  maxHeight,
  attributes,
  children,
}: {
  tag: string;
  height?: number;
  maxHeight?: number;
  attributes: Record<string, unknown>;
  children: ReactNode;
}) {
  const content = useRef<HTMLElement>(null);
  return (
    <div className={styles.blockFrame}>
      {createElement(
        tag,
        {
          ...attributes,
          ref: content,
          style: { height, maxHeight },
          className: [attributes.className, styles.blockContent].filter(Boolean).join(' '),
          tabIndex: 0,
        },
        children
      )}
      <FlexyScrollbar contentRef={content} orientation="vertical" overlay visibleWhileScrolling />
      {tag === 'pre' && (
        <FlexyScrollbar
          contentRef={content}
          overlay
          visibleWhileScrolling
          wheelToHorizontal={false}
        />
      )}
    </div>
  );
}

const previewKeys = new WeakMap<object, number>();
let sequence = 0;
function previewKey(part: ReportPart, index: number): string | number {
  if (typeof part === 'string') return 'text-' + index;
  if (part.monitor) return part.monitor.id;
  const known = previewKeys.get(part);
  if (known !== undefined) return known;
  previewKeys.set(part, ++sequence);
  return sequence;
}

export function ReportPreview({
  node,
  parts,
  preview,
  readOnly = false,
  panel = 'node',
}: {
  node: string;
  parts: ReportPart[];
  preview: RefObject<HTMLDivElement | null>;
  readOnly?: boolean;
  panel?: 'node' | 'sidebar';
}) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  const choosing = useRef('');
  const choose = useCallback((url: string) => {
    choosing.current = url;
    picker.current?.click();
  }, []);
  const draw = useCallback(
    function drawPart(part: ReportPart, key: number): ReactNode {
      if (typeof part === 'string') return part;
      if (part.monitor)
        return (
          <ReportSlotView
            key={part.monitor.id}
            monitor={part.monitor}
            node={node}
            preview={preview}
            readOnly={readOnly}
            panel={panel}
          />
        );
      const { tag, attrs, children, imageAddress } = part;
      if (imageAddress) {
        return (
          <span
            key={key}
            className={styles.placeholder}
            data-bm-report-image-placeholder
            onDragOver={event => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onDrop={event => {
              event.preventDefault();
              event.stopPropagation();
              // A folder is left out, as on the sheet: the first file dropped is the image
              const { files, folders } = droppedFiles(event.dataTransfer);
              if (folders) showSnack(t('tools.bitsmixer.sheet.dropFolders', { count: folders }));
              const file = files[0];
              if (file) void storeReportImage(node, imageAddress, file);
            }}
          >
            <span>{children.map(drawPart)}</span>
            <button type="button" onClick={() => void storeReportImage(node, imageAddress)}>
              {t('tools.bitsmixer.nodes.report.embed')}
            </button>
            <button type="button" onClick={() => choose(imageAddress)}>
              {t('tools.bitsmixer.nodes.report.chooseFile')}
            </button>
          </span>
        );
      }
      const { class: className, checked, href, ...rest } = attrs;
      if (tag === 'a' && typeof href === 'string') {
        const anchor = href.startsWith('#');
        return (
          <a
            key={key}
            {...rest}
            className={typeof className === 'string' ? className : undefined}
            href={href}
            target={!anchor ? '_blank' : undefined}
            rel={!anchor ? 'noopener noreferrer' : undefined}
            onClick={event => {
              if (anchor) {
                event.preventDefault();
                let id = href.slice(1);
                try {
                  id = decodeURIComponent(id);
                } catch {
                  /* The fragment stays as typed. */
                }
                const parent = preview.current;
                const target = Array.from(parent?.querySelectorAll('[id]') ?? []).find(
                  el => el.id === id
                );
                if (!parent || !target) return;
                parent.scrollTop +=
                  target.getBoundingClientRect().top - parent.getBoundingClientRect().top;
              } else if (typeof window.openExternalUrl === 'function') {
                event.preventDefault();
                openExternalLink(href);
              }
            }}
          >
            {children.map(drawPart)}
          </a>
        );
      }
      if (part.height !== undefined || part.maxHeight !== undefined)
        return (
          <ScrollBlock
            key={key}
            tag={tag}
            height={part.height}
            maxHeight={part.maxHeight}
            attributes={{ ...rest, className }}
          >
            {children.map(drawPart)}
          </ScrollBlock>
        );
      return createElement(
        tag,
        {
          ...rest,
          key,
          className,
          style: part.layout,
          ...(tag === 'input' ? { checked: !!checked, readOnly: true } : {}),
        },
        children.length ? children.map(drawPart) : undefined
      );
    },
    [node, preview, choose, readOnly, panel, t]
  );
  return (
    <div
      ref={preview}
      className={`report-reading ${styles.preview}`}
      style={reportCodeTheme}
      data-bm-report-preview
      data-selects-text
    >
      {parts.map((part, index) => (
        <PreviewBlock key={previewKey(part, index)} part={part} draw={draw} />
      ))}
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        data-bm-report-choose-image
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file && choosing.current) void storeReportImage(node, choosing.current, file);
          event.currentTarget.value = '';
        }}
      />
    </div>
  );
}
