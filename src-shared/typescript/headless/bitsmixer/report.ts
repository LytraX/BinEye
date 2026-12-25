/**
 * A Report's answer: its values read by the readers of the app's own export, and its page made by
 * the same code, as Markdown and as HTML. What the page draws on a canvas stands in as words: an
 * Entropy view's chart is its numbers, an image the page draws again as PNG keeps its own bytes
 */
import type { BmInputValue } from '../../tools/bitsmixer/client/types';
import { drawnSize, fitScale, scaleOf } from '../../tools/bitsmixer/image-model';
import { specOf } from '../../tools/bitsmixer/ops';
import { probePrefix } from '../../tools/bitsmixer/projection/hidden-ids';
import { edgeTo, nodeIn } from '../../tools/bitsmixer/projection/lookup';
import type { ReadSheet } from '../../tools/bitsmixer/projection/read-manifest';
import { reportMarkdown, reportPortId } from '../../tools/bitsmixer/projection/report-markdown';
import { readReportView, reportViewId } from '../../tools/bitsmixer/projection/report-view-options';
import type { BmEdge, ReportNode } from '../../tools/bitsmixer/projection/sheet';
import { reportError } from '../../tools/bitsmixer/report/errors';
import {
  colouredReportParts,
  reportHtml,
  reportMarkdownExport,
} from '../../tools/bitsmixer/report/export';
import { REPORT_IMAGE_MAX, reportImageData } from '../../tools/bitsmixer/report/images';
import { renderReport, type ReportValue } from '../../tools/bitsmixer/report/render';
import {
  readReportSlot,
  REPORT_TEXT_MAX,
  reportNoValue,
  reportReadError,
  type ReportFormatText,
  type ReportSlotSource,
} from '../../tools/bitsmixer/report/values';
import {
  readReportViewExport,
  REPORT_VIEW_WIDTH,
  type ReportPictures,
} from '../../tools/bitsmixer/report/view-export';
import { exportSignature } from '../../utils/export-signature';
import { hexToBytes } from '../../utils/hex';
import { engineCommand } from '../host';
import { say } from '../texts';
import { NEVER_ABORTED } from '../url';
import { headlessClient } from './client';
import { NeedsPage, ValueError } from './engine-value';
import { wireSource, wireType } from './specs';
import { blockLines, cutText, frequencyText, type ViewAnswer } from './views';

/** What a document's source gives the engine, by its id; and the name of a file it is */
export interface ReportSources {
  value(id: string): BmInputValue | undefined;
  name(id: string): string | undefined;
}

let probes = 0;

/** A text in its format's own layout, by the parser and formatter the app's probe runs */
const formatText: ReportFormatText = async (text, format) => {
  const prefix = probePrefix(`report-format-${++probes}`);
  const input = prefix + 'input';
  const parse = prefix + 'parse';
  const write = prefix + 'format';
  const parser = `parse.${format}.parse`;
  const formatter = `format.${format}.format`;
  const parseSpec = specOf(parser);
  const formatSpec = specOf(formatter);
  const record = parseSpec?.outputs.find(out => out.type === 'record')?.id ?? 'out';
  const added: string[] = [];
  const add = (id: string, node: object, wires: { from: string; to: string }[] = []) => {
    engineCommand({ cmd: 'edit', edit: { addNode: { id, ...node, wires } } });
    added.push(id);
  };
  try {
    add(input, { type: 'input', value: { text, valueType: 'text' } });
    add(parse, { type: 'op', op: parser, opVersion: parseSpec?.version, params: {} }, [
      { from: input + '.out', to: parse + '.in' },
    ]);
    add(write, { type: 'op', op: formatter, opVersion: formatSpec?.version, params: {} }, [
      { from: parse + '.' + record, to: write + '.in' },
    ]);
    return await headlessClient().request(write, 'out', 0, REPORT_TEXT_MAX + 1).result;
  } finally {
    for (const id of added.reverse()) engineCommand({ cmd: 'edit', edit: { removeNode: id } });
  }
};

/** A value read for the page, or what the page says in its place; the program's own stops go up */
async function readOr(read: () => Promise<ReportValue>): Promise<ReportValue> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof NeedsPage || error instanceof ValueError) throw error;
    return reportReadError(error);
  }
}

/** The charts and pictures of one view in the Report, and what of them only a page draws */
function picturesOf(slot: string, notes: string[]): ReportPictures {
  return {
    entropy({ settings, values, counts }) {
      notes.push(say('cli.report.chart', { slot }));
      const text =
        settings.mode === 'frequency'
          ? frequencyText(counts ?? [])
          : values.length
            ? `${blockLines(values, settings.blockSize, false).join('\n')}\n`
            : `${say('tools.bitsmixer.nodes.entropy.empty')}\n`;
      return { kind: 'code', text: text.trimEnd() };
    },
    image({ type, bytes, header, settings }) {
      const data = reportImageData(bytes)?.data;
      if (!data) throw reportError('imageLimits');
      if (type !== 'png')
        notes.push(say('cli.report.ownImage', { slot, type: type.toUpperCase() }));
      if (!header) {
        notes.push(say('cli.report.unscaled', { slot }));
        return Promise.resolve({ kind: 'image', data });
      }
      const dims = drawnSize(header);
      const fit = fitScale(dims, { width: REPORT_VIEW_WIDTH, height: settings.height });
      const displayWidth = Math.max(1, Math.round(dims.width * scaleOf(settings.zoom, fit)));
      return Promise.resolve({ kind: 'image', data, displayWidth });
    },
  };
}

/** A picture put in the Report's text, from the document's source of it */
async function pictureOf(value: BmInputValue | undefined, size: number): Promise<ReportValue> {
  const unavailable = reportReadError(reportError('imageMissing'));
  if (!value || size > REPORT_IMAGE_MAX) return unavailable;
  let bytes: Uint8Array | null = null;
  if ('hex' in value) bytes = hexToBytes(value.hex);
  else if ('file' in value || 'entry' in value) {
    const read = new Uint8Array(size);
    for (let at = 0; at < size; ) {
      const part = await headlessClient().readInputBytes(value, at, size - at);
      if (!part.length || part.length > size - at) return unavailable;
      read.set(part, at);
      at += part.length;
    }
    bytes = read;
  }
  const picture = bytes && bytes.length === size ? reportImageData(bytes) : null;
  return picture ? { kind: 'image', data: picture.data } : unavailable;
}

/** A Report's page as the app saves it: Markdown, and HTML for a file that asks for it */
export async function reportAnswer(
  sheet: ReadSheet,
  view: ReportNode,
  sources: ReportSources,
  /** Whether a wire brings no value (`wireEmpty`) */
  empty: (edge: BmEdge) => boolean
): Promise<ViewAnswer> {
  const client = headlessClient();
  const signal = NEVER_ABORTED;
  const markdown = reportMarkdown(view);
  const values = new Map<string, ReportValue>();
  const readings = new Map<string, ReportSlotSource>();
  for (const name of markdown.names) {
    const port = reportPortId(name);
    const edge = edgeTo(sheet.edges, { node: view.id, port });
    if (!edge) continue;
    const from = empty(edge) ? null : wireSource(sheet, edge);
    if (!from) {
      values.set(name, reportNoValue(name));
      continue;
    }
    const start = nodeIn(sheet.nodes, from.node);
    const reading: ReportSlotSource = {
      resultId: from.node,
      port: from.port,
      type: wireType(sheet, edge),
      name: start?.kind === 'file' && start.source ? sources.name(start.source) : undefined,
    };
    readings.set(name, reading);
    const value = await readOr(() =>
      readReportSlot(client, view.id, port, reading, signal, formatText)
    );
    values.set(name, { ...value, sourceType: reading.type });
  }
  const notes: string[] = [];
  const views = new Map<string, ReportValue>();
  for (const slot of markdown.occurrences) {
    const source = readings.get(slot.name);
    const settings = source && readReportView(slot.options, source.type);
    if (!source || !settings) continue;
    const id = reportViewId(view.id, slot.name, slot.occurrence ?? 0);
    views.set(
      id,
      await readOr(() =>
        readReportViewExport(
          client,
          view.id,
          reportPortId(slot.name),
          id,
          source,
          settings,
          picturesOf(slot.name, notes),
          signal
        )
      )
    );
  }
  const pictures = new Map<string, ReportValue>();
  for (const image of view.images)
    pictures.set(image.source, await pictureOf(sources.value(image.source), image.size));
  const render = () => renderReport(view, values, pictures, undefined, views);
  const signature = exportSignature('bitsmixer');
  const text = reportMarkdownExport(render(), signature);
  const json = cutText(text);
  return {
    report: { markdown: json.text, ...(json.cut ? { cut: true as const } : {}) },
    shown: text,
    page: reportHtml(await colouredReportParts(render), signature),
    ...(notes.length ? { inPage: notes } : {}),
  };
}
