import { useEffect, useMemo, useState } from 'react';
import i18n from 'i18next';
import { errorText, specOf } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { wiredSource, type WiredSource } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { isEmbedded } from '@shared/format/bitsmixer/schema';
import { hexPairs } from '@/bitsmixer/utils/format';
import { boolShown, numberValueShown } from '@/bitsmixer/utils/value-text';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { FORMAT, TRAILER_SIZE, decodeTrailer } from '@shared/tools/bitsmixer/record/record';
import {
  REPORT_FORMATS,
  reportFormatNode,
  reportImageNode,
  type ReportFormat,
} from '@shared/tools/bitsmixer/projection/graph';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import type { ReportImage } from '@shared/tools/bitsmixer/projection/sheet';
import { probePrefix } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { readListInfo, readListItem } from '../lists/use-list';
import { detectImageType } from '../image/image-model';
import { REPORT_IMAGE_MAX, reportImageData } from './report-images';
import type { ReportValue } from './report-render';

export const REPORT_TEXT_MAX = 64 * 1024;
const dec = new TextDecoder();
const wait: ReportValue = { kind: 'waiting' };
const unavailable: ReportValue = { kind: 'error', text: 'Stored image is unavailable.' };
const unitSize = (n: number) => {
  const [factor, unit] = n >= 1024 ** 2 ? [1024 ** 2, 'MB'] : n >= 1024 ? [1024, 'KB'] : [1, 'B'];
  return `${Number((n / Number(factor)).toFixed(1))} ${unit}`;
};

function clipped(bytes: Uint8Array, size: number | null): string | undefined {
  if ((size ?? bytes.length) > REPORT_TEXT_MAX)
    return `first 64 KB of ${unitSize(size ?? bytes.length)}`;
  return undefined;
}

export function reportWindow(type: string, value: BmWindow, format?: ReportFormat): ReportValue {
  const { bytes, size } = value;
  const note = clipped(bytes, size);
  const part = bytes.subarray(0, REPORT_TEXT_MAX);
  if (type === 'number' || type === 'bool') {
    const text = type === 'number' ? numberValueShown(bytes) : boolShown(bytes);
    return text === null
      ? { kind: 'error', text: 'Invalid scalar value.' }
      : { kind: 'inline', text };
  }
  if (format) return { kind: 'code', language: format, text: dec.decode(part), note };
  if (type === 'bytes' || type === 'image') {
    const rows: string[] = [];
    for (let at = 0; at < part.length; at += 16) rows.push(hexPairs(part.subarray(at, at + 16)));
    return { kind: 'code', language: 'hex', text: rows.join('\n'), note };
  }
  const text = dec.decode(part);
  return {
    kind: note || text.length > 120 || text.includes('\n') ? 'paragraph' : 'inline',
    text,
    note,
  };
}

function recordFormat(code: number | undefined): ReportFormat {
  return REPORT_FORMATS.find(format => FORMAT[format] === code) ?? 'json';
}

function detectedFormat(window: BmWindow): ReportFormat | undefined {
  return REPORT_FORMATS.find(format =>
    window.formats?.matches.some(match => match.id === format || match.id.endsWith('.' + format))
  );
}

let probeSequence = 0;

/** Formats a complete text window with the same parser and formatter as the picker. */
async function formatText(
  text: string,
  format: ReportFormat,
  signal: AbortSignal
): Promise<BmWindow> {
  const name = `report-format-${++probeSequence}`;
  const prefix = probePrefix(name);
  const input = prefix + 'input';
  const parse = prefix + 'parse';
  const write = prefix + 'format';
  const parser = `parse.${format}.parse`;
  const formatter = `format.${format}.format`;
  const parseSpec = specOf(parser);
  const formatSpec = specOf(formatter);
  signal.throwIfAborted();
  runtime.setProbe(name, {
    nodes: {
      [input]: { type: 'input', value: { text, valueType: 'text' } },
      [parse]: { type: 'op', op: parser, opVersion: parseSpec?.version, params: {} },
      [write]: { type: 'op', op: formatter, opVersion: formatSpec?.version, params: {} },
    },
    wires: [
      { from: input + '.out', to: parse + '.in' },
      {
        from: parse + '.' + (parseSpec?.outputs.find(out => out.type === 'record')?.id ?? 'out'),
        to: write + '.in',
      },
    ],
  });
  try {
    const client = await runtime.engineClient();
    await runtime.whenSent([write], 5000, signal);
    const request = client.request(write, 'out', 0, REPORT_TEXT_MAX + 1, { priority: 2 });
    const abort = () => request.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try {
      signal.throwIfAborted();
      return await request.result;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  } finally {
    runtime.setProbe(name, null);
  }
}

async function readSlot(
  id: string,
  port: string,
  source: WiredSource,
  signal: AbortSignal
): Promise<ReportValue> {
  const client = await runtime.ensureClient();
  const read = async (
    offset: number,
    length: number,
    node = source.resultId,
    output = source.port,
    format = false
  ) => {
    signal.throwIfAborted();
    const request = client.request(node, output, offset, length, { priority: 2, format });
    const abort = () => request.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try {
      return await request.result;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
  const type = source.type;
  if (type === 'record') {
    const head = await read(0, 1);
    if (head.size === null || head.size < TRAILER_SIZE)
      throw new Error('The record is incomplete.');
    const trailer = await read(head.size - TRAILER_SIZE, TRAILER_SIZE);
    const format = recordFormat(decodeTrailer(trailer.bytes)?.format);
    const value = await read(0, REPORT_TEXT_MAX + 1, reportFormatNode(id, port, format), 'out');
    return reportWindow('text', value, format);
  }
  if (isList(type) || itemOf(type)) {
    const info = await readListInfo(client, source.resultId, source.port);
    if (!info) throw new Error('The list is incomplete.');
    const items: string[] = [];
    let remaining = REPORT_TEXT_MAX;
    for (let i = 0; i < Math.min(info.count, 128) && remaining > 0; i++) {
      signal.throwIfAborted();
      const item = await readListItem(
        client,
        source.resultId,
        source.port,
        info,
        i,
        Math.min(remaining, 4096)
      );
      if (!item) break;
      const { head } = item;
      const value =
        info.item === 'number'
          ? numberValueShown(head)
          : info.item === 'bool'
            ? boolShown(head)
            : info.item === 'bytes'
              ? hexPairs(head)
              : dec.decode(head);
      items.push((value ?? '') + (item.length > head.length ? '…' : ''));
      remaining -= Math.max(1, head.length);
    }
    return {
      kind: 'list',
      items,
      note: items.length < info.count ? `first ${items.length} of ${info.count} items` : undefined,
    };
  }
  const scalar = type === 'number' || type === 'bool';
  const head = await read(0, scalar ? 132 : REPORT_TEXT_MAX + 1, undefined, undefined, !scalar);
  if (!scalar && type !== 'text' && detectImageType(head.bytes)) {
    if ((head.size ?? head.bytes.length) > REPORT_IMAGE_MAX)
      throw new Error('The image exceeds 10 MB.');
    const size = head.size;
    const bytes = size === null ? new Uint8Array(REPORT_IMAGE_MAX + 1) : new Uint8Array(size);
    bytes.set(head.bytes.subarray(0, bytes.length));
    let at = Math.min(head.bytes.length, bytes.length);
    while (at < bytes.length) {
      const next = await read(at, Math.min(REPORT_TEXT_MAX, bytes.length - at));
      bytes.set(next.bytes, at);
      at += next.bytes.length;
      if (next.size !== null && next.size > REPORT_IMAGE_MAX)
        throw new Error('The image exceeds 10 MB.');
      if (!next.bytes.length || (next.size !== null && at >= next.size)) break;
    }
    const image = reportImageData(bytes.subarray(0, at));
    if (!image) throw new Error('The image exceeds the display limits.');
    return { kind: 'image', data: image.data };
  }
  const format = detectedFormat(head);
  if (format && !scalar) {
    if (head.size !== null && head.size <= REPORT_TEXT_MAX) {
      try {
        return reportWindow(
          'text',
          await formatText(dec.decode(head.bytes), format, signal),
          format
        );
      } catch {
        signal.throwIfAborted();
      }
    }
    return reportWindow('text', head, format);
  }
  return reportWindow(type, head);
}

/** Ignore windows belonging to a replaced wire or an earlier value key. */
export function useReportSlot(id: string, name: string): ReportValue | undefined {
  const port = reportPortId(name);
  const raw = useSheetStore(s => JSON.stringify(wiredSource(s, { node: id, port })));
  const load = useSheetStore(s => s.loads);
  const source = useMemo(() => JSON.parse(raw) as WiredSource | null, [raw]);
  const valueKey = useValueKey(source?.resultId, source?.port);
  const recordReady = useValueKey(
    source?.type === 'record' ? reportFormatNode(id, port, 'json') : null
  );
  const failure = useEngineStore(s => (source ? s.results[source.resultId]?.error : undefined));
  const [read, setRead] = useState<{ key: string; value: ReportValue }>();
  const key = JSON.stringify([load, raw, valueKey, recordReady]);
  useEffect(() => {
    if (!source || !valueKey || failure || (source.type === 'record' && !recordReady)) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    const run = () => {
      void readSlot(id, port, source, stop.signal).then(
        value => {
          if (!stop.signal.aborted) setRead({ key, value });
        },
        (error: unknown) => {
          if (stop.signal.aborted) return;
          if (
            error instanceof BmError &&
            (error.code === 'stale' || error.code === 'engine-gone')
          ) {
            retry = setTimeout(run, 100);
            return;
          }
          const text =
            error instanceof BmError && error.key
              ? errorText({ key: error.key, values: error.values ?? {}, node: error.node })
              : error instanceof Error
                ? error.message
                : i18n.t('tools.bitsmixer.nodes.report.readFailed');
          setRead({ key, value: { kind: 'error', text } });
        }
      );
    };
    run();
    return () => {
      stop.abort();
      clearTimeout(retry);
    };
  }, [source, id, port, key, valueKey, recordReady, failure]);
  if (!source) return undefined;
  if (failure) return { kind: 'error', text: errorText(failure) };
  return read?.key === key ? read.value : wait;
}

export function reportImageKey(source: string): string {
  return 'image:' + source;
}

export function useStoredReportImage(id: string, image: ReportImage): ReportValue {
  const node = reportImageNode(id, image.source);
  const load = useSheetStore(s => s.loads);
  const ready = useSourceStore(s => {
    const source = s.sources[image.source];
    return source?.state === 'ready' && source.ref.kind === 'data' && isEmbedded(source.ref);
  });
  const engineKey = useValueKey(node);
  const key = JSON.stringify([load, engineKey, image.size]);
  const [read, setRead] = useState<{ key: string; value: ReportValue }>();
  const size = image.size;
  useEffect(() => {
    if (!engineKey || size > REPORT_IMAGE_MAX) return;
    let active = true;
    let cancel: (() => void) | undefined;
    const readImage = async () => {
      const client = await runtime.ensureClient();
      const bytes = new Uint8Array(size);
      for (let at = 0; active && at < size; ) {
        const request = client.request(node, 'out', at, Math.min(REPORT_TEXT_MAX, size - at), {
          priority: 2,
        });
        cancel = () => request.cancel();
        const part = await request.result;
        if (!part.bytes.length || part.bytes.length > size - at)
          throw new Error('Stored image is incomplete.');
        bytes.set(part.bytes, at);
        at += part.bytes.length;
      }
      if (!active) return;
      const picture = reportImageData(bytes);
      if (!picture) throw new Error('Stored image is unavailable.');
      setRead({ key, value: { kind: 'image', data: picture.data } });
    };
    void readImage().catch((error: unknown) => {
      if (active)
        setRead({
          key,
          value: { kind: 'error', text: error instanceof Error ? error.message : String(error) },
        });
    });
    return () => {
      active = false;
      cancel?.();
    };
  }, [node, size, key, engineKey]);
  return read?.key === key ? read.value : ready ? wait : unavailable;
}
