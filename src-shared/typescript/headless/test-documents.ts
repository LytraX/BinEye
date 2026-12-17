/** The tests' documents, and a run of one by the program's arguments */
import { TextEncoder as NodeTextEncoder } from 'node:util';
import { BITSMIXER_MIMETYPE } from '../format/bitsmixer/schema';
import { DETECT_BYTES } from '../format/common/detect';
import { main } from './main';
import type { RunResult } from './output';
import { installHost, type StandIn } from './test-host';

/** Not the script's own, which needs a host */
export const utf8 = (text: string) => new NodeTextEncoder().encode(text);

/** How a BitsMixer document's file starts: the engine reads the rest */
export const CONTAINER = new Uint8Array(DETECT_BYTES);
CONTAINER.set([0x50, 0x4b, 3, 4]);
CONTAINER[26] = 'mimetype'.length;
CONTAINER.set(utf8(`mimetype${BITSMIXER_MIMETYPE}`), 30);

const DOCUMENT = '/work/doc.bineye';

/** The program's answer to its arguments; `doc.bineye` is the document `given` describes */
export async function runProgram(given: StandIn, words: string[]) {
  const files = { [DOCUMENT]: given.manifest ? CONTAINER : '', ...given.files };
  const log = installHost({ ...given, files });
  const exitCode = await main(words);
  return { log, exitCode, stdout: log.stdout, stderr: log.stderr };
}

/** A document's results as JSON */
export async function runDocument(given: StandIn, path = DOCUMENT, ...options: string[]) {
  const { log, exitCode } = await runProgram(given, ['run', path, '--format', 'json', ...options]);
  return { log, exitCode, result: JSON.parse(log.stdout) as RunResult };
}

export const number = (id: string, int: string, bits: number, signMap = {}) => ({
  ...{ id, type: 'number', x: 0, y: 0, refId: null, int, intResolution: bits, signMap },
  converters: ['A16'],
});
export const wordsMonitor = (id: string, name?: string, signed = false) => ({
  ...{ id, type: 'monitor', x: 0, y: 0, monitorType: 'number', converters: [], signed },
  ...(name ? { name } : {}),
});
export const wordsEdge = (from: string, to: string) => ({
  from: { node: from, port: 'output' },
  to: { node: to, port: 'input' },
});
export const calculator = (
  id: string,
  displayName: string,
  nodes: object[],
  edges: object[] = []
) => ({
  ...{ id, displayName, type: 'calculator', zoom: 1, pan: { x: 0, y: 0 } },
  ...{ nodes, edges },
});
export const wordsDocument = (...sheets: object[]) =>
  JSON.stringify({ tool: 'words', version: 2, sheets });

const AT = { x: 0, y: 0 };
export const bitsMixerSheet = (
  id: string,
  displayName: string,
  nodes: object[],
  edges: object[]
) => ({
  ...{ id, displayName, zoom: 1, pan: AT },
  ...{ nodes, edges },
});
export const bitsMixerDocument = <Sheet extends object>(
  sheets: Sheet[],
  sources: object[] = []
) => ({
  ...{ tool: 'bitsmixer', version: 1, id: 'doc' },
  ...{ sheets, sources },
});
export const inputNode = (id: string, source: string, name?: string) => ({
  ...{ id, type: 'input', ...AT, source },
  ...(name ? { name } : {}),
});
/** An Input's bytes as typed in Text mode; `more` has other fields, or a hex `form` */
export const dataSource = (id: string, value: string, more: object = {}) => ({
  ...{ id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text' },
  ...{ value, ...more },
});
export const opNode = (id: string, op: string, params: object = {}) => ({
  ...{ id, type: 'op', ...AT, op, opVersion: 1, params },
});
export const viewNode = (id: string, monitorType: string, name?: string) => ({
  ...{ id, type: 'monitor', ...AT, monitorType, width: 400, height: 200 },
  ...(monitorType === 'entropy' ? { kindVersion: 1 } : {}),
  ...(monitorType === 'report'
    ? { kindVersion: 1, text: '', syntax: 'brace', mode: 'preview', slots: [], images: [] }
    : {}),
  ...(name ? { name } : {}),
});
export const wire = (from: string, to: string, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});
