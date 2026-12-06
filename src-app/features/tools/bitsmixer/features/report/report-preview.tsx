import { createElement, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { showSnack } from '@shared/ui/snack';
import { openExternalLink } from '@ui/markdown-links';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { documents } from '../document/document';
import { embedReportImage } from './report-images';
import type { ReportPart } from './report-render';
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
    const source = sources.newId();
    sources.put(source, documents.embedBytes(source, url, bytes));
    const images = target.images.filter(current => current.url !== url);
    if (!sheet.editReport(node, { images: [...images, { url, source, size: bytes.length }] }))
      sources.remove(source);
  } catch (error) {
    if (useSheetStore.getState().loads === loads && pending.get(key) === request) {
      showSnack(error instanceof Error ? error.message : String(error), { variant: 'error' });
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

export function ReportPreview({
  node,
  parts,
  preview,
}: {
  node: string;
  parts: ReportPart[];
  preview: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  const choosing = useRef('');
  const choose = (url: string) => {
    choosing.current = url;
    picker.current?.click();
  };
  const draw = (part: ReportPart, key: number): ReactNode => {
    if (typeof part === 'string') return part;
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
            const file = event.dataTransfer.files[0];
            if (file) void storeReportImage(node, imageAddress, file);
          }}
        >
          <span>{children.map(draw)}</span>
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
          {children.map(draw)}
        </a>
      );
    }
    return createElement(
      tag,
      {
        ...rest,
        key,
        className,
        ...(tag === 'input' ? { checked: !!checked, readOnly: true } : {}),
      },
      children.length ? children.map(draw) : undefined
    );
  };
  return (
    <div ref={preview} className={`report-reading ${styles.preview}`} data-bm-report-preview>
      {parts.map(draw)}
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
