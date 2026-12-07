import i18n from 'i18next';
import { errorText, specOf } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import {
  captureSource,
  isRuntimeSource,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { hexPairs } from '@/bitsmixer/utils/format';
import { loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { boolShown, numberValueShown } from '@/bitsmixer/utils/value-text';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { FORMAT, TRAILER_SIZE, decodeTrailer } from '@shared/tools/bitsmixer/record/record';
import {
  REPORT_FORMATS,
  reportDetectNode,
  reportFormatNode,
  type ReportFormat,
} from '@shared/tools/bitsmixer/projection/graph';
import { probePrefix } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { readListInfo, readListItem } from '../lists/use-list';
import { detectImageType } from '../image/image-model';
import { REPORT_IMAGE_MAX, reportImageData } from './report-images';
import { REPORT_TEXT_MAX, reportHex, type ReportValue } from './report-render';
import { hexToBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';

export { REPORT_TEXT_MAX };
const dec = new TextDecoder();
const unavailable: ReportValue = { kind: 'error', text: 'Stored image is unavailable.' };
const unitSize = (n: number) => {
  const [factor, unit] = n >= 1024 ** 2 ? [1024 ** 2, 'MB'] : n >= 1024 ? [1024, 'KB'] : [1, 'B'];
  return `${Number((n / Number(factor)).toFixed(1))} ${unit}`;
};

export function clipped(bytes: Uint8Array, size: number | null): string | undefined {
  if ((size ?? bytes.length) > REPORT_TEXT_MAX)
    return `first 64 KB of ${unitSize(size ?? bytes.length)}`;
  return undefined;
}

export function reportWindow(
  type: string,
  value: BmWindow,
  format?: ReportFormat | 'markdown',
  decoded?: string
): ReportValue {
  const { bytes, size } = value;
  const note = clipped(bytes, size);
  const part = bytes.subarray(0, REPORT_TEXT_MAX);
  if (type === 'number' || type === 'bool') {
    const text = type === 'number' ? numberValueShown(bytes) : boolShown(bytes);
    return text === null
      ? { kind: 'error', text: 'Invalid scalar value.' }
      : { kind: type === 'number' ? 'number' : 'inline', text };
  }
  if (format)
    return { kind: 'code', language: format, text: decoded ?? dec.decode(part), note, bytes: part };
  if ((type === 'bytes' || type === 'image') && decoded === undefined)
    return {
      kind: 'code',
      language: 'hex',
      text: reportHex(part),
      decoded: dec.decode(part),
      note,
      bytes: part,
    };
  const text = decoded ?? dec.decode(part);
  return {
    kind: note || text.length > 120 || text.includes('\n') ? 'paragraph' : 'inline',
    text,
    note,
    bytes: part,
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

function namedFormat(name: string | undefined): ReportFormat | 'markdown' | undefined {
  const ext = name?.split('.').at(-1)?.toLowerCase();
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'yml') return 'yaml';
  return REPORT_FORMATS.find(format => format === ext);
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

export interface ReportSlotSource {
  resultId: string;
  port: string;
  type: string;
  name?: string;
}

export function reportReader(client: BmClient, source: ReportSlotSource, signal: AbortSignal) {
  return async (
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
    } catch (error) {
      // The slot and its readers can be planned while a sheet or instance is still arriving
      // in the engine. A missing projected node at that point is transient.
      if (
        error instanceof BmError &&
        (error.key === 'engine.errors.graphUnknownNode' ||
          (node !== source.resultId && error.key === 'engine.errors.inputMissing'))
      )
        throw new BmError('stale', error.message, { key: error.key, node, values: error.values });
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
}

export async function readReportSlot(
  client: BmClient,
  id: string,
  port: string,
  source: ReportSlotSource,
  signal: AbortSignal
): Promise<ReportValue> {
  const read = reportReader(client, source, signal);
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
    const info = await readListInfo(client, source.resultId, source.port, 2, signal);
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
        Math.min(remaining, 4096),
        2,
        signal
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
  if (scalar) return reportWindow(type, head);
  let decoded: string | undefined;
  if (type === 'bytes') {
    const detector = reportDetectNode(id, port);
    const [found, encoding] = await Promise.all([
      read(0, 1, detector, 'found'),
      read(0, 256, detector, 'encoding'),
    ]);
    if (found.bytes[0] === 1) {
      const codec = await loadEncoding(dec.decode(encoding.bytes));
      decoded = (
        codec?.decode(head.bytes.subarray(0, REPORT_TEXT_MAX)).text ?? dec.decode(head.bytes)
      ).replace(/^\uFEFF/, '');
    }
  }
  const text = decoded ?? dec.decode(head.bytes.subarray(0, REPORT_TEXT_MAX));
  const looksMarkdown = /^ {0,3}(?:#{1,6}[ \t]+\S|(?:```|~~~)[\w+-]*[ \t]*$)/m.test(text);
  const format =
    namedFormat(source.name) ?? detectedFormat(head) ?? (looksMarkdown ? 'markdown' : undefined);
  if (format && (type !== 'bytes' || decoded !== undefined)) {
    if (format === 'markdown') return reportWindow(type, head, format, text);
    if (head.size !== null && head.size <= REPORT_TEXT_MAX) {
      try {
        const formatted = reportWindow('text', await formatText(text, format, signal), format);
        return formatted.kind === 'code'
          ? { ...formatted, bytes: head.bytes, decoded: text }
          : formatted;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof BmError && error.code === 'cancelled') throw error;
      }
    }
    return reportWindow(type, head, format, text);
  }
  return reportWindow(type, head, undefined, decoded);
}

export function reportReadError(error: unknown): ReportValue {
  const text =
    error instanceof BmError && error.key
      ? errorText({ key: error.key, values: error.values ?? {}, node: error.node })
      : error instanceof Error
        ? error.message
        : i18n.t('tools.bitsmixer.nodes.report.readFailed');
  return { kind: 'error', text };
}

export async function readReportImage(
  client: BmClient,
  source: SourceRuntime | InlineDataDoc | undefined,
  size: number,
  signal: AbortSignal
): Promise<ReportValue> {
  if (!source || size > REPORT_IMAGE_MAX) return unavailable;
  if (!isRuntimeSource(source)) {
    const picture = source.form === 'hex' && reportImageData(hexToBytes(source.value));
    return picture ? { kind: 'image', data: picture.data } : unavailable;
  }
  const bytes = await captureSource(client, source, size, signal);
  const picture = bytes && reportImageData(bytes);
  return picture ? { kind: 'image', data: picture.data } : unavailable;
}
