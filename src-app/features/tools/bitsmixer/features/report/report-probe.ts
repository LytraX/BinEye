import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmWindow } from '@shared/tools/bitsmixer/client/types';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import { probePrefix } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { ReportFormat } from '@shared/tools/bitsmixer/projection/graph';
import { reportError } from '@shared/tools/bitsmixer/report/errors';
import { REPORT_IMAGE_MAX, reportImageData } from '@shared/tools/bitsmixer/report/images';
import type { ReportValue } from '@shared/tools/bitsmixer/report/render';
import { REPORT_TEXT_MAX, reportReadError } from '@shared/tools/bitsmixer/report/values';
import { hexToBytes } from '@shared/utils/hex';
import { runtime } from '../../engine/runtime';
import { captureSource, isRuntimeSource, type SourceRuntime } from '../../stores/source-store';

const unavailable = () => reportReadError(reportError('imageMissing'));

let probeSequence = 0;

/** Formats a complete text window with the same parser and formatter as the picker. */
export async function formatText(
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

export async function readReportImage(
  client: BmClient,
  source: SourceRuntime | InlineDataDoc | undefined,
  size: number,
  signal: AbortSignal
): Promise<ReportValue> {
  if (!source || size > REPORT_IMAGE_MAX) return unavailable();
  if (!isRuntimeSource(source)) {
    const picture = source.form === 'hex' && reportImageData(hexToBytes(source.value));
    return picture ? { kind: 'image', data: picture.data } : unavailable();
  }
  const bytes = await captureSource(client, source, size, signal);
  const picture = bytes && reportImageData(bytes);
  return picture ? { kind: 'image', data: picture.data } : unavailable();
}
