import { opSpecs } from 'virtual:bitsmixer-ops';
import { parseManifest, type ManifestReadError } from '../format/bitsmixer';
import { isEmbedded, isKnownSourceDoc, type SourceDoc } from '../format/bitsmixer/schema';
import type { BmInputValue } from '../tools/bitsmixer/client/types';
import { encodingOf, loadEncoding } from '../tools/bitsmixer/encodings/encodings';
import { candidates, classify } from '../tools/bitsmixer/links/rules';
import { convertedType, passesThrough } from '../tools/bitsmixer/projection/converters';
import { embeddedValue } from '../tools/bitsmixer/projection/embedded-data';
import { graphProjection } from '../tools/bitsmixer/projection/graph';
import { recordJsonId } from '../tools/bitsmixer/projection/hidden-ids';
import { inlineBytes } from '../tools/bitsmixer/projection/inline-data';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import { portRules } from '../tools/bitsmixer/projection/ports';
import { manifestReader, type ReadSheet } from '../tools/bitsmixer/projection/read-manifest';
import { MONITOR_IN, type BmUiNode } from '../tools/bitsmixer/projection/sheet';
import { bytesToHex } from '../utils/hex';
import { readValue, ValueError } from './engine-value';
import { EngineRefusal, engineCommand } from './host';
import { DocumentError, type NotRun, type RunError, type RunOutput } from './output';

const SPECS = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => SPECS.get(id);

const { fromManifest } = manifestReader(specOf);
const { projectGraph, wireSource } = graphProjection(specOf);
const { converterOf, outputTypeOf, missingInput } = portRules(specOf);

const TEXTS = 'tools.bitsmixer.document';
const SOURCE_TEXTS = 'tools.bitsmixer.sources';
/** The document's container in the engine */
const DOC = 'document';

const NO_INPUT = 'tools.bitsmixer.sidebar.noInput';

/** The monitors that show the value wired into them: the others make theirs in the page */
const SHOWS_INPUT: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.image',
  'monitor.save',
]);

function openManifest(file: string): { manifest: string; entries: Set<string> } {
  try {
    const reply = engineCommand({ cmd: 'docOpen', doc: DOC, file });
    const entries = (reply.entries ?? []) as { name: string }[];
    return { manifest: String(reply.manifest), entries: new Set(entries.map(e => e.name)) };
  } catch (error) {
    if (error instanceof EngineRefusal && error.error.code === 'document')
      throw new DocumentError({ key: `${TEXTS}.container.${String(error.error.reason)}` });
    throw error;
  }
}

/** The key and values of the sentence the app shows */
function manifestError(error: ManifestReadError): RunError {
  const key = `${TEXTS}.errors.${error.code}`;
  if (error.code === 'newerVersion') return { key, values: { version: String(error.version) } };
  return error.code === 'invalidValue' ? { key, values: { where: error.where } } : { key };
}

/** A source's value for the engine, or why it has none */
async function sourceValue(
  ref: SourceDoc,
  path: string,
  entries: ReadonlySet<string>
): Promise<BmInputValue | RunError> {
  const none = (key: string): RunError => ({ key: `${SOURCE_TEXTS}.${key}` });
  if (!isKnownSourceDoc(ref)) return none('unsupported.newer');
  if (isEmbedded(ref))
    return entries.has(ref.entry) ? embeddedValue(ref, DOC) : none('entryMissing');
  if (ref.kind === 'data') {
    if (ref.form === 'text' && encodingOf(ref.encoding)) await loadEncoding(ref.encoding);
    const bytes = inlineBytes(ref);
    return bytes ? { hex: bytesToHex(bytes) } : none('unsupported.encoding');
  }
  const { platform } = bineyeHost;
  const { relative, absolute, platform: from } = ref.path ?? {};
  const link = {
    name: ref.name,
    path: {
      relative: relative ?? undefined,
      absolute: absolute ?? undefined,
      platform: from ?? undefined,
    },
  };
  for (const candidate of candidates(link, path, platform).list) {
    // A network path signs in to its server by being opened: only local files are
    const { kind, path: local } = classify(candidate.path, platform);
    if (kind !== 'local') continue;
    const opened = bineyeHost.openFile(local);
    if ('file' in opened) return { file: opened.file };
  }
  return none('missingNowhere');
}

/** Every named monitor's value */
export async function runBitsMixer(
  file: string,
  path: string
): Promise<{ outputs: RunOutput[]; notRun: NotRun[] }> {
  const opened = openManifest(file);
  const parsed = parseManifest(opened.manifest, {
    isEffectOp: op => specOf(op)?.purity === 'effect',
  });
  if (!parsed.success) throw new DocumentError(manifestError(parsed.error));
  const { sheets, sources } = fromManifest(parsed.manifest);
  const values = new Map<string, BmInputValue>();
  const unread = new Map<string, RunError>();
  for (const ref of sources) {
    const value = await sourceValue(ref, path, opened.entries);
    if ('key' in value) unread.set(ref.id, value);
    else values.set(ref.id, value);
  }

  const outputs: RunOutput[] = [];
  const notRun: NotRun[] = [];
  for (const sheet of sheets) {
    const monitors = sheet.nodes.flatMap(node => {
      const name = node.kind.startsWith('monitor.') ? givenName(node) : undefined;
      return name === undefined
        ? []
        : [{ node, at: { sheet: sheet.displayName, name, id: node.id } }];
    });
    const shown = monitors.filter(({ node }) => SHOWS_INPUT.has(node.kind));
    for (const { node, at } of monitors)
      if (!SHOWS_INPUT.has(node.kind)) notRun.push({ ...at, kind: node.kind });
    if (!shown.length) continue;
    // The engine holds one sheet's graph at a time, as the app's active one
    const graph = projectGraph(sheet, id => (id ? (values.get(id) ?? null) : null));
    engineCommand({
      cmd: 'load',
      graph: { ...graph, ...(sheet.chains ? { chains: sheet.chains.graph } : {}) },
    });
    for (const { node, at } of shown)
      outputs.push({ ...at, ...outputOf(sheet, node, graph.nodes) });
  }
  return { outputs, notRun };

  /** The first source before a node that couldn't be read */
  function unreadBefore(
    sheet: ReadSheet,
    id: string,
    seen = new Set<string>()
  ): RunError | undefined {
    if (!unread.size || seen.has(id)) return undefined;
    seen.add(id);
    const node = sheet.nodes.find(n => n.id === id);
    const source = node && 'source' in node && node.source ? unread.get(node.source) : undefined;
    if (source) return { ...source, node: id };
    for (const { from, to } of sheet.edges) {
      const error = to.node === id ? unreadBefore(sheet, from.node, seen) : undefined;
      if (error) return error;
    }
    return undefined;
  }

  function outputOf(
    sheet: ReadSheet,
    node: BmUiNode,
    nodes: Readonly<Record<string, unknown>>
  ): Partial<RunOutput> {
    const unreadSource = unreadBefore(sheet, node.id);
    if (unreadSource) return { error: unreadSource };
    const hasValue = (id: string | null) => id !== null && values.has(id);
    const edge = sheet.edges.find(e => e.to.node === node.id && e.to.port === MONITOR_IN);
    const from = edge && wireSource(sheet, edge);
    // The engine would read an input with no wire as an empty value
    if (!from || missingInput(sheet, node.id, new Set(), hasValue) !== null)
      return { error: { key: NO_INPUT, node: node.id } };
    const carried = outputTypeOf(sheet, edge.from);
    const converter = converterOf(sheet, edge);
    const type =
      converter && !passesThrough(converter) ? convertedType(carried, converter.op) : carried;
    const json = recordJsonId(from.node, from.port);
    try {
      return readValue(type, from, json in nodes ? { node: json, port: 'out' } : null);
    } catch (error) {
      if (error instanceof ValueError) return { type, error: error.error };
      throw error;
    }
  }
}
