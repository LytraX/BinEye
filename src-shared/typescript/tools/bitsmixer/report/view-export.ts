import i18n from 'i18next';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { reportDetectNode, reportFormatNode } from '@shared/tools/bitsmixer/projection/graph';
import {
  entropyId,
  frequencyId,
  textDetectId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  reportTextViewId,
  type ReportViewSettings,
} from '@shared/tools/bitsmixer/projection/report-view-options';
import { COUNTS_TYPE, TEXT_AUTO } from '@shared/tools/bitsmixer/projection/sheet';
import {
  recordItemOf,
  decodeTrailer,
  FORMAT,
  isContainer,
  isMarkup,
  ITEM_SIZE,
  TRAILER_SIZE,
  XML_STYLE,
} from '@shared/tools/bitsmixer/record/record';
import { asciiOf, offsetDigits } from '../byte-text';
import { hexOffset, hexPairs } from '@shared/utils/hex';
import { boolShown, numberValueShown } from '@shared/tools/bitsmixer/value-text';
import {
  BLOCKS_CHUNK,
  ENTROPY_ITEM,
  itemsOfSize,
  readByteCounts,
  readEntropies,
} from '@shared/tools/bitsmixer/entropy/entropy-model';
import {
  detectImageType,
  fileZoom,
  headerDimensions,
  IMAGE_CHUNK,
  overLimit,
  type Dimensions,
  type ImageType,
} from '../image-model';
import { readCounts } from '@shared/tools/bitsmixer/entropy/counts';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { readListInfo, readListItem } from '@shared/tools/bitsmixer/list-read';
import { itemPreview } from '../list-preview';
import { recordFactsOf } from '@shared/tools/bitsmixer/record/record-facts';
import { recordLineText } from '../record/record-line';
import { autoEncodingId, autoFrom } from '../encodings/auto';
import {
  keyOf,
  previewOf,
  rangesOf,
  treeContainerText,
  xmlLeafText,
  xmlPreviewOf,
} from '../record/row-text';
import { PAGE_ITEMS, readFieldTables } from '../record/field-tables';
import {
  clipped,
  imageSource,
  reportReader,
  REPORT_TEXT_MAX,
  type ReportSlotSource,
} from './values';
import { reportError } from './errors';
import { REPORT_IMAGE_MAX } from './images';
import type { ReportValue } from './render';

/** How wide a view's chart is drawn, and the most an image is shown at by its zoom's fit */
export const REPORT_VIEW_WIDTH = 720;

/** What an Entropy view's chart is drawn from */
export interface ReportEntropy {
  settings: ReportViewSettings;
  /** Each block's entropy, in bits a byte (the blocks modes) */
  values: number[];
  /** Each byte value's count (the frequency mode) */
  counts: number[] | null;
  /** A histogram's own counts, in place of the bytes' */
  list: readonly bigint[] | null;
  /** The last offset, as the axis writes it */
  axisEnd: string;
}

/** An Image view's picture: its bytes whole, an image of `type` within the limits by its header */
export interface ReportPicture {
  type: ImageType;
  bytes: Uint8Array;
  header: Dimensions | null;
  settings: ReportViewSettings;
}

/** What draws a view's chart and picture: a canvas in the app, without one what stands in */
export interface ReportPictures {
  entropy(chart: ReportEntropy): ReportValue;
  image(picture: ReportPicture): Promise<ReportValue>;
}

const utf8 = new TextDecoder();
const encoder = new TextEncoder();
type Read = ReturnType<typeof reportReader>;

function hexRows(bytes: Uint8Array, size: number) {
  const digits = offsetDigits(size);
  const rows: string[] = [];
  for (let at = 0; at < bytes.length; at += 16) {
    const row = bytes.subarray(at, at + 16);
    const first = hexPairs(row.subarray(0, 8)).padEnd(23);
    const second = hexPairs(row.subarray(8)).padEnd(23);
    rows.push(
      `${hexOffset(at, digits)}  ${first}  ${second}  ${Array.from(row, asciiOf).join('')}`
    );
  }
  return rows.join('\n');
}

async function treeOutline(read: Read): Promise<ReportValue> {
  const head = await read(0, 1);
  if (head.size === null) throw new BmError('stale', 'The record is still being read.');
  if (head.size < TRAILER_SIZE) throw reportError('record');
  const tail = await read(head.size - TRAILER_SIZE, TRAILER_SIZE);
  const parsed = decodeTrailer(tail.bytes);
  if (!parsed) throw reportError('record');
  const trailer = parsed;
  // A Fields record's enum and flags fields show their names, as in the Tree view. Tables that
  // can't be read leave the values in bare hex: the outline is still exported
  const tables =
    trailer.format === FORMAT.fields
      ? await readFieldTables(trailer, async (offset, n) => (await read(offset, n)).bytes).catch(
          () => null
        )
      : null;
  const pages = new Map<number, Uint8Array>();
  const rows: string[] = [];
  let total = 0;
  let clippedOutline = false;
  async function item(index: number) {
    const page = Math.floor(index / PAGE_ITEMS) * PAGE_ITEMS;
    let bytes = pages.get(page);
    if (!bytes) {
      bytes = (
        await read(
          trailer.itemsOffset + page * ITEM_SIZE,
          Math.min(PAGE_ITEMS, trailer.itemCount - page) * ITEM_SIZE
        )
      ).bytes;
      pages.set(page, bytes);
    }
    return recordItemOf(bytes, (index - page) * ITEM_SIZE, trailer);
  }
  const root = await item(trailer.root);
  if (!root) throw reportError('record');
  const children = isContainer(root) ? root.count : 0;
  for (let index = -1; index < children; index++) {
    const row = index < 0 ? root : await item(root.first + index);
    if (!row) break;
    const xml = isMarkup(trailer.format);
    if (xml && row.kind === 'text' && (row.style & XML_STYLE.space) !== 0) continue;
    const ranges = await Promise.all(
      rangesOf(row).map(async range => ({
        ...range,
        bytes: (await read(range.offset, range.length)).bytes,
      }))
    );
    const bytes = (offset: number, length: number) =>
      ranges.find(range => range.offset === offset && range.length === length)?.bytes;
    const head = ranges.find(range => range.offset === row.offset)?.bytes;
    const preview = (xml ? xmlPreviewOf(row, head) : previewOf(row, head, tables)) ?? '';
    const label = index < 0 ? '$' : (keyOf(row, { bytes }) ?? String(index));
    const shape = !xml && isContainer(row) ? treeContainerText(row, i18n.t.bind(i18n)) : row.kind;
    const data = preview || shape;
    const leaf = xml ? xmlLeafText(row, head) : null;
    const line = `${index < 0 ? '' : '  '}${label}: ${data}${leaf ? ' ' + leaf : ''}`;
    total += encoder.encode(line).length + 1;
    if (total > REPORT_TEXT_MAX) {
      clippedOutline = true;
      break;
    }
    rows.push(line);
  }
  return {
    kind: 'code',
    text: rows.join('\n'),
    note: clippedOutline
      ? (clipped(tail.bytes, head.size) ?? i18n.t('tools.bitsmixer.nodes.report.notes.outline'))
      : undefined,
  };
}

async function listOutline(
  client: BmClient,
  source: ReportSlotSource,
  signal: AbortSignal
): Promise<ReportValue> {
  const { resultId, port } = source;
  const info = await readListInfo(client, resultId, port, 2, signal);
  if (!info) throw reportError('list');
  const rows: string[] = [];
  let total = 0;
  for (let at = 0; at < info.count; at += 16) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(16, info.count - at) }, (_, index) =>
        readListItem(client, resultId, port, info, at + index, undefined, 2, signal)
      )
    );
    for (const [index, item] of batch.entries()) {
      if (!item) throw reportError('list');
      const line = `${at + index}: ${itemPreview(i18n.t.bind(i18n), info.item, item)}`;
      total += encoder.encode(line).length + 1;
      if (total > REPORT_TEXT_MAX) {
        return {
          kind: 'code',
          text: rows.join('\n'),
          note:
            clipped(new Uint8Array(), info.size) ??
            i18n.t('tools.bitsmixer.nodes.report.notes.outline'),
        };
      }
      rows.push(line);
    }
  }
  return { kind: 'code', text: rows.join('\n') };
}

async function recordSummary(read: Read): Promise<ReportValue> {
  const head = await read(0, 1);
  if (head.size === null) throw new BmError('stale', 'The record is still being read.');
  if (head.size < TRAILER_SIZE) throw reportError('record');
  const tail = await read(head.size - TRAILER_SIZE, TRAILER_SIZE);
  const facts = recordFactsOf(tail.bytes, head.size, false);
  if (!facts) throw reportError('record');
  return { kind: 'code', text: recordLineText(facts) };
}

async function entropyPicture(
  read: Read,
  id: string,
  settings: ReportViewSettings,
  pictures: ReportPictures
): Promise<ReportValue> {
  const { mode } = settings;
  let counts: number[] | null = null;
  const values: number[] = [];
  let axisEnd = '';
  if (mode === 'frequency') {
    counts = readByteCounts(await read(0, 256 * (12 + 16) + 64, frequencyId(id), 'counts'));
    if (!counts) throw new BmError('stale', 'Byte counts are still being read.');
  } else {
    const source = await read(0, 1);
    for (;;) {
      const window = await read(
        values.length * ENTROPY_ITEM,
        BLOCKS_CHUNK * ENTROPY_ITEM,
        entropyId(id),
        'blocks'
      );
      const total = window.size === null ? Infinity : itemsOfSize(window.size);
      const next = readEntropies(window.bytes, total - values.length);
      values.push(...next);
      if (values.length >= total) break;
      if (!next.length) throw new BmError('stale', 'Entropy is still being read.');
    }
    const size = source.size ?? values.length * settings.blockSize;
    axisEnd = '0x' + hexOffset(size, Math.max(4, size.toString(16).length)).toUpperCase();
  }
  return pictures.entropy({ settings, values, counts, list: null, axisEnd });
}

/** A histogram's counts, which no op of the view's own gives */
async function countsPicture(
  client: BmClient,
  source: ReportSlotSource,
  settings: ReportViewSettings,
  pictures: ReportPictures,
  signal: AbortSignal
): Promise<ReportValue> {
  const read = await readCounts(client, source.resultId, source.port, 2, signal);
  if (!read) throw reportError('list');
  const { counts: list, problem } = read;
  if (problem) return { kind: 'paragraph', text: asTr(i18n.t)(problem.key, problem.values) };
  return pictures.entropy({
    settings: { ...settings, mode: 'frequency' },
    values: [],
    counts: null,
    list,
    axisEnd: '',
  });
}

async function imagePicture(
  read: Read,
  settings: ReportViewSettings,
  pictures: ReportPictures
): Promise<ReportValue> {
  const chunks: Uint8Array[] = [];
  const first = await read(0, IMAGE_CHUNK);
  const type = detectImageType(first.bytes);
  if (!type) throw reportError('notImage');
  const header = headerDimensions(type, first.bytes);
  if (overLimit(first.size, header)) throw reportError('imageLimits');
  let window = first;
  let total = 0;
  for (;;) {
    total += window.bytes.length;
    if (total > REPORT_IMAGE_MAX || (window.size ?? 0) > REPORT_IMAGE_MAX)
      throw reportError('imageSize');
    chunks.push(window.bytes);
    if (window.size !== null && total >= window.size) break;
    if (window.state === 'done' && window.bytes.length < IMAGE_CHUNK) break;
    if (!window.bytes.length) throw new BmError('stale', 'The image is still being read.');
    window = await read(total, IMAGE_CHUNK);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return pictures.image({ type, bytes, header, settings });
}

export async function readReportViewExport(
  client: BmClient,
  report: string,
  port: string,
  id: string,
  slot: ReportSlotSource,
  settings: ReportViewSettings,
  pictures: ReportPictures,
  signal: AbortSignal
): Promise<ReportValue> {
  if (slot.type === 'image' && settings.view === 'text')
    return { kind: 'paragraph', text: i18n.t('tools.bitsmixer.image.notShown') };
  const source = imageSource(slot, settings.view === 'image' ? 'png' : 'pixels');
  const read = reportReader(client, source, signal);
  const item = itemOf(source.type);
  if (settings.view === 'tree')
    return item ? listOutline(client, source, signal) : treeOutline(read);
  if (settings.view === 'entropy' && source.type === COUNTS_TYPE)
    return countsPicture(client, source, settings, pictures, signal);
  if (settings.view === 'entropy') return entropyPicture(read, id, settings, pictures);
  if (settings.view === 'image') {
    const zoom = slot.type === 'image' ? settings.zoom : fileZoom(settings.zoom);
    return imagePicture(read, { ...settings, zoom }, pictures);
  }
  let type = item ?? source.type;
  let bytes: Uint8Array;
  let size: number | null;
  if (item) {
    const info = await readListInfo(client, source.resultId, source.port, 2, signal);
    if (!info) throw reportError('list');
    const first = info.count
      ? await readListItem(
          client,
          source.resultId,
          source.port,
          info,
          0,
          REPORT_TEXT_MAX,
          2,
          signal
        )
      : null;
    bytes = first?.head ?? new Uint8Array();
    size = first?.length ?? 0;
  } else if (type === 'record') {
    if (settings.view === 'hex') return recordSummary(read);
    try {
      ({ bytes, size } = await read(
        0,
        REPORT_TEXT_MAX + 1,
        reportFormatNode(report, port, 'json'),
        'out'
      ));
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BmError) || error.code !== 'op-error') throw error;
      return recordSummary(read);
    }
    type = 'text';
  } else {
    ({ bytes, size } = await read(0, REPORT_TEXT_MAX + 1));
  }
  const note = clipped(bytes, size);
  bytes = bytes.subarray(0, REPORT_TEXT_MAX);
  if (type === 'number' || type === 'bool')
    return {
      kind: 'code',
      text: (type === 'number' ? numberValueShown(bytes) : boolShown(bytes)) ?? '',
      note,
    };
  if (settings.view === 'hex')
    return { kind: 'code', text: hexRows(bytes, size ?? bytes.length), language: 'hex', note };
  let encoding = type === 'text' ? 'utf-8' : settings.encoding;
  if (encoding === TEXT_AUTO) {
    const detector = item
      ? textDetectId(reportTextViewId(id, 'export'))
      : reportDetectNode(report, port);
    const [found, label] = await Promise.all([
      read(0, 1, detector, 'found'),
      read(0, 256, detector, 'encoding'),
    ]);
    encoding = autoEncodingId(autoFrom(found.bytes[0] === 1, utf8.decode(label.bytes)));
  }
  const codec = await loadEncoding(encoding);
  return {
    kind: 'code',
    text: (codec?.decode(bytes).text ?? utf8.decode(bytes)).replace(/^\uFEFF/, ''),
    note,
  };
}
