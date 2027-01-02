/** A BitsMixer document as the commands see it */
import { sidesOf } from '../../domain/wire-sides';
import { parseManifest, type ManifestReadError } from '../../format/bitsmixer';
import { definitionsIn, type ChainRead } from '../../format/bitsmixer/chains';
import { loadChainTexts } from '../../tools/bitsmixer/projection/inline-data';
import { isEmbedded, type ChainDoc, type SourceDoc } from '../../format/bitsmixer/schema';
import {
  secretNamed,
  variableSecrets,
  type Variable,
  type VariableEnvironment,
  type VariablesRead,
} from '../../format/bitsmixer/variables';
import { readStoredReply } from '../../format/bitsmixer/stored-reply';
import type { BmInputValue } from '../../tools/bitsmixer/client/types';
import {
  readSecretsBlock,
  type DocumentSecretsRead,
  type OpenedSecrets,
} from '../../tools/bitsmixer/document-secrets';
import { isEffectOp, opText, registerOpTexts, specOf } from '../../tools/bitsmixer/ops';
import { kindTitle, opaqueKind } from '../../tools/bitsmixer/node-titles';
import { chainPortLabel } from '../../tools/bitsmixer/chain-texts';
import { definitionSheet } from '../../tools/bitsmixer/edit/chain-sheet';
import { estimatedSize } from '../../tools/bitsmixer/edit/node-sizes';
import { wiredAt } from '../../tools/bitsmixer/param-rows';
import { chainPorts } from '../../tools/bitsmixer/projection/chain-interface';
import { givenName } from '../../tools/bitsmixer/projection/node-names';
import { engineRepeat } from '../../tools/bitsmixer/projection/repeat-form';
import { edgeTo, nodeIn } from '../../tools/bitsmixer/projection/lookup';
import { patchOfRef } from '../../tools/bitsmixer/projection/embedded-data';
import { nodeSources } from '../../tools/bitsmixer/projection/node-sources';
import { isRequestNode } from '../../tools/bitsmixer/projection/request';
import { isAfterRequest } from '../../tools/bitsmixer/projection/request-press';
import type { ReplyValues } from '../../tools/bitsmixer/projection/request-graph';
import { sheetSecrets } from '../../tools/bitsmixer/projection/secret';
import { environmentOf, valueIn, withNames } from '../../tools/bitsmixer/projection/variables';
import { portNameOf } from '../../tools/bitsmixer/port-names';
import { storedPorts } from '../../tools/bitsmixer/stored-reply';
import type { ReadSheet } from '../../tools/bitsmixer/projection/read-manifest';
import {
  FILE_OUT,
  MONITOR_IN,
  type BmEdge,
  type BmUiNode,
  type TextMonitorNode,
} from '../../tools/bitsmixer/projection/sheet';
import {
  ValueProblem,
  type DocumentGraph,
  type GraphChain,
  type GraphNode,
  type GraphVariables,
  type GraphWire,
  type DocumentInput,
  type DocumentOutput,
  type DocumentSecret,
  type OpenDocument,
} from '../document';
import { framesOf } from '../frames';
import { headlessClient } from './client';
import { probePrefix, variableTextId } from '../../tools/bitsmixer/projection/hidden-ids';
import { bytesToHex } from '../../utils/hex';
import { EngineRefusal, engineCommand, runError, type EngineError } from '../host';
import {
  DocumentError,
  type NamedNode,
  type NotRun,
  type RunError,
  type RunOutput,
  type ValueWarning,
} from '../output';
import { fileError } from '../commands/run-writes';
import { say } from '../texts';
import { OUT_OF_TIME, PAST_END, settleValue, ValueError } from './engine-value';
import { FileEmbedded, type Embedded } from './embedded';
import { showing, shownSecrets } from './engine-window';
import { givenInput, isInput, savedValue, type InputNode } from './inputs';
import { nodesBefore } from './nodes-before';
import {
  ANSWERS,
  SheetRun,
  pageNodeBefore,
  secretsOn,
  type Answered,
  type AnswerView,
} from './sheet-run';
import { shownText } from './shown-text';
import { replyValues, sourceValue, type Sources } from './sources';
import {
  DOC,
  chainGraphs,
  fromManifest,
  outputTypeOf,
  portsOf,
  projectGraph,
  wireSource,
  wireType,
} from './specs';
import { kindTitleOf, titleOf, withText } from './texts';

const TEXTS = 'tools.bitsmixer.document';
/** The start of the source a given value is: others may read the document's own */
const GIVEN = 'given:';

/** The views that show the value wired into them: the others make theirs in the page */
const SHOWS_INPUT: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.image',
  'monitor.save',
]);

/** What gives values that nothing shows; an input's own value is no result */
const GIVES_VALUES: ReadonlySet<BmUiNode['kind']> = new Set([
  'op',
  'chain',
  'tree',
  'monitor.tree',
]);

/** The key and values of the sentence the app shows */
function manifestError(error: ManifestReadError): RunError {
  const key = `${TEXTS}.errors.${error.code}`;
  if (error.code === 'newerVersion') return { key, values: { version: String(error.version) } };
  return error.code === 'invalidValue' ? { key, values: { where: error.where } } : { key };
}

/** A view the program puts on a sheet, for an output that nothing shows */
function viewOf(id: string): TextMonitorNode {
  return { id, x: 0, y: 0, kind: 'monitor.text', width: 0, height: 0, encoding: 'utf-8' };
}

const wiresOf = (edges: readonly BmEdge[]): GraphWire[] =>
  edges.map(edge => ({
    from: { node: edge.from.node, port: edge.from.port },
    to: { node: edge.to.node, port: edge.to.port },
    ...sidesOf(edge),
  }));

const withNode = (sheet: ReadSheet, node: BmUiNode): ReadSheet => ({
  ...sheet,
  nodes: sheet.nodes.map(n => (n.id === node.id ? node : n)),
});

/** What an output is called after its node's title, where a node has several */
function portTitle(node: BmUiNode, port: string): string | undefined {
  if (node.kind === 'op') return opText(node.op, `ports.${port}.label`);
  if (node.kind === 'monitor.tree') return node.pins.find(({ id }) => id === port)?.name;
  if (isRequestNode(node)) return portNameOf(node, port);
  if (node.kind !== 'chain') return undefined;
  const { label } = portsOf(node).find(p => p.id === port && p.direction === 'out') ?? {};
  return chainPortLabel(node.definition, { port, name: label ?? port });
}

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The names of a group's secrets in one environment, by their variables */
function secretsNamed(
  variables: readonly Variable[],
  values: VariableEnvironment['values']
): { secrets?: Record<string, string> } {
  const named = variables.flatMap(({ id }) => {
    const secret = secretNamed(values[id]);
    return secret === null ? [] : [[id, secret]];
  });
  return named.length ? { secrets: Object.fromEntries(named) } : {};
}

function graphVariables(read: VariablesRead): { variables?: GraphVariables } {
  const { state, groups, unreadable } = read;
  if (state === 'none') return {};
  const problem = state === 'known' ? (unreadable ? 'unreadable' : null) : state;
  if (!groups.length && !problem) return {};
  return {
    variables: {
      groups: groups.map(group => ({
        id: group.id,
        name: group.name,
        picked: environmentOf(group)?.id ?? '',
        variables: group.variables.map(({ id, name }) => ({ id, name })),
        environments: group.environments.map(({ id, name, values }) => ({
          id,
          name,
          ...secretsNamed(group.variables, values),
          values: Object.fromEntries(
            group.variables.flatMap(variable =>
              valueIn({ id, name, values }, variable.id) === null
                ? []
                : [[variable.id, textOrNull(values[variable.id])]]
            )
          ),
        })),
      })),
      ...(problem ? { note: say(`cli.describe.variablesNote.${problem}`) } : {}),
    },
  };
}

class BitsMixerDocument implements OpenDocument {
  readonly inputs: readonly DocumentInput[];
  readonly outputs: readonly Output[];
  readonly secrets: readonly DocumentSecret[];
  readonly keptSecrets: DocumentSecretsRead | null;
  private readonly sheets = new Map<string, ReadSheet>();
  private readonly lacking = new Map<string, ValueWarning>();
  private readonly refs: ReadonlyMap<string, SourceDoc>;
  private readonly sources: Sources & {
    values: Map<string, BmInputValue>;
    unread: Map<string, RunError>;
    replies: Map<string, ReplyValues | RunError>;
  } = { values: new Map(), unread: new Map(), replies: new Map() };
  /** Lists whose items only the engine can read */
  private readonly lists: DocumentInput[] = [];
  private last:
    | { sheet: ReadSheet; run: SheetRun; view: BmUiNode; shown: readonly string[] }
    | undefined;
  private secretValues: ReadonlyMap<string, string> = new Map();
  private shownOutputs: ReadonlySet<DocumentOutput> = new Set();
  /** The sheets as the document has them, before any value is given */
  private readonly own: readonly ReadSheet[];
  /** The document as `graph` gives it, once asked for: no value given changes it */
  private drawn: DocumentGraph | undefined;
  /** The files it opened besides its own: a link's */
  private readonly opened: string[] = [];

  constructor(
    readonly id: string,
    sheets: readonly ReadSheet[],
    refs: readonly SourceDoc[],
    private readonly chains: ChainRead,
    private readonly embedded: Embedded,
    private readonly secretsBlock: unknown,
    private readonly variables: VariablesRead
  ) {
    this.keptSecrets = readSecretsBlock(secretsBlock);
    this.refs = new Map(refs.map(ref => [ref.id, ref]));
    this.own = sheets;
    for (const sheet of sheets) this.sheets.set(sheet.id, sheet);
    this.inputs = sheets.flatMap(sheet =>
      sheet.nodes.flatMap(node => (isInput(node) ? [this.inputOf(sheet, node)] : []))
    );
    this.outputs = sheets.flatMap(sheet =>
      sheet.nodes.flatMap(node => this.outputsOf(sheet, node))
    );
    const ofNodes = sheets.flatMap((sheet): DocumentSecret[] =>
      sheet.nodes.flatMap(node =>
        node.kind === 'secret'
          ? [
              {
                ...namedNode(this.placeOf(sheet, node)),
                name: node.name,
                form: node.form,
                ...this.keptOf(node.name),
              },
            ]
          : []
      )
    );
    this.secrets = [...ofNodes, ...this.environmentSecrets()];
  }

  /** Those that the variables name, in every environment, also where this build can't use the group */
  private environmentSecrets(): DocumentSecret[] {
    const { groups, raw } = this.variables;
    const places = new Map<unknown, Omit<DocumentSecret, 'name' | 'form'>>();
    for (const group of groups)
      for (const { id, name, values } of group.environments)
        for (const variable of group.variables)
          places.set(values[variable.id], {
            ...{ sheet: `${group.name}, ${name}`, sheetId: variable.id, id: variable.id },
            environment: {
              ...{ group: group.id, groupName: group.name, id, name },
              ...{ variable: variable.id, variableName: variable.name },
            },
          });
    return variableSecrets(raw).map(({ name, value }) => ({
      ...(places.get(value) ?? { sheet: '', sheetId: '', id: '' }),
      name,
      form: 'text',
      ...this.keptOf(name),
    }));
  }

  private keptOf(name: string): { keptInDocument?: true } {
    return this.keptSecrets?.names.includes(name) ? { keptInDocument: true } : {};
  }

  openSecrets(password: string): Promise<OpenedSecrets> {
    return headlessClient().secretsOpen({ block: this.secretsBlock, password });
  }

  private readonly refOf = (source: string) => this.refs.get(source);

  reset(): void {
    this.sheets.clear();
    for (const sheet of this.own) this.sheets.set(sheet.id, sheet);
    // A linked file is found again at the next call, through the folders' check as they are then:
    // one allowed, taken away or made since counts
    const found = (id: string) => {
      const ref = this.refs.get(id);
      return id.startsWith(GIVEN) || (ref !== undefined && !isEmbedded(ref) && ref.kind !== 'data');
    };
    for (const [id, value] of [...this.sources.values])
      if (found(id) || 'file' in value) this.sources.values.delete(id);
    for (const id of [...this.sources.unread.keys()]) if (found(id)) this.sources.unread.delete(id);
    this.sources.replies.clear();
    for (const file of this.opened.splice(0)) bineyeHost.releaseFile(file);
    this.lists.length = 0;
    this.last = undefined;
    this.giveSecrets(new Map(), []);
  }

  giveSecrets(values: ReadonlyMap<string, string>, shown: readonly DocumentOutput[]): void {
    this.secretValues = values;
    this.shownOutputs = new Set(shown);
  }

  secretsBefore(outputs: readonly DocumentOutput[]): DocumentSecret[] {
    return this.own.flatMap(sheet => {
      const asked = outputs.filter(({ sheetId }) => sheetId === sheet.id).map(({ id }) => id);
      const { nodes, edges } = withNames(sheet);
      const before = withBefore(edges, asked);
      const named = sheetSecrets(sheet);
      const environment = edges.flatMap(({ from, to }): DocumentSecret[] => {
        const secret = named.get(variableTextId(from.node, from.port));
        const reader = nodeIn(nodes, to.node);
        if (!secret || !reader || !before.has(reader.id)) return [];
        const { name } = secret;
        const at = namedNode(this.placeOf(sheet, reader));
        return [{ ...at, name, form: 'text', ...this.keptOf(name) }];
      });
      return [
        ...this.secrets.filter(({ sheetId, id }) => sheetId === sheet.id && before.has(id)),
        ...new Map(environment.map(secret => [secret.name, secret])).values(),
      ];
    });
  }

  reopen(): boolean {
    return this.embedded.reopen();
  }

  release(): void {
    for (const file of this.opened.splice(0)) bineyeHost.releaseFile(file);
    this.embedded.release();
  }

  damaged(outputs?: readonly DocumentOutput[]): (NamedNode & { isPicture: boolean })[] {
    return [...this.sheets.values()].flatMap(sheet => {
      const asked = outputs?.filter(({ sheetId }) => sheetId === sheet.id).map(({ id }) => id);
      const taken = asked && withBefore(sheet.edges, asked);
      return sheet.nodes.flatMap(node => {
        const isTaken = !taken || taken.has(node.id);
        if (!isTaken || !nodeSources(node).some(id => this.isDamaged(id))) return [];
        return [
          { ...namedNode(this.placeOf(sheet, node)), isPicture: node.kind === 'monitor.report' },
        ];
      });
    });
  }

  lacks(): ValueWarning[] {
    return [...this.lacking.values()];
  }

  /** What a view's value lacks: a node that several values come from says it once */
  private hearLacks(sheet: ReadSheet, run: SheetRun, view: BmUiNode): void {
    for (const { node: id, key, text } of run.lacksOf(view)) {
      const node = nodeIn(sheet.nodes, id);
      if (!node) continue;
      const place = namedNode(this.placeOf(sheet, node));
      this.lacking.set(JSON.stringify([sheet.id, id, key, text]), { ...place, key, text });
    }
  }

  private isDamaged(source: string): boolean {
    const ref = this.refs.get(source);
    // An edited value isn't the one that was stored
    return !!ref && isEmbedded(ref) && !patchOfRef(ref).length && this.embedded.isDamaged(ref);
  }

  graph(): DocumentGraph {
    this.drawn ??= {
      sheets: this.own.map(sheet => {
        const nodes = sheet.nodes.map(node => {
          const { width, height } = estimatedSize(node, {
            sourceOf: this.refOf,
            wired: wiredAt(sheet.edges, node.id),
            isAfter: isAfterRequest(sheet, node),
          });
          return { ...this.graphNode(node), x: node.x, y: node.y, width, height };
        });
        return {
          id: sheet.id,
          name: sheet.displayName,
          nodes,
          wires: wiresOf(sheet.edges),
          ...framesOf(sheet.frames, nodes),
        };
      }),
      chains: this.chains.entries.flatMap(entry =>
        'definition' in entry ? [this.graphChain(entry.definition)] : []
      ),
      ...graphVariables(this.variables),
    };
    return this.drawn;
  }

  private graphNode(node: BmUiNode): GraphNode {
    const name = givenName(node);
    return {
      id: node.id,
      kind: node.kind,
      title: this.titleIn(node),
      ...(name === undefined ? {} : { name }),
      ...(node.kind === 'op' ? { op: node.op, params: { ...node.params } } : {}),
      ...(node.kind === 'op' && node.bypass ? { bypass: true as const } : {}),
      ...((node.kind === 'op' || node.kind === 'chain') && node.repeat
        ? { repeat: engineRepeat(node.repeat) }
        : {}),
      ...(node.kind === 'monitor.check' ? { rules: node.rows } : {}),
      ...(node.kind === 'secret' ? { form: node.form, ...this.keptOf(node.name) } : {}),
      ...(node.kind === 'chain'
        ? {
            chain: { id: node.definition.id, version: node.definition.defVersion },
            ...(Object.keys(node.params).length ? { params: { ...node.params } } : {}),
          }
        : {}),
      ...(node.kind === 'variables'
        ? {
            variables: {
              group: node.group,
              ...(node.environment === undefined ? {} : { environment: node.environment }),
            },
          }
        : {}),
    };
  }

  private graphChain(definition: ChainDoc): GraphChain {
    const { nodes, edges } = definitionSheet(definition, this.chains);
    const { inputs, outputs } = chainPorts(definition);
    const port = (one: (typeof inputs)[number] | (typeof outputs)[number]) => ({
      port: one.port,
      name: chainPortLabel(definition, one),
      type: one.valueType,
      node: one.id,
    });
    return {
      id: definition.id,
      version: definition.defVersion,
      name: definition.card.name,
      inputs: inputs.map(port),
      outputs: outputs.map(port),
      params: definition.params.map(({ id, name, targets }) => ({
        id,
        name,
        targets: targets.map(({ node, param }) => ({ node, param })),
      })),
      nodes: nodes.map(node => this.graphNode(node)),
      wires: wiresOf(edges),
    };
  }

  inputValue(input: DocumentInput): DocumentOutput | null {
    const sheet = this.own.find(({ id }) => id === input.sheetId);
    const node = sheet && nodeIn(sheet.nodes, input.id);
    const port = node && portsOf(node).find(({ direction }) => direction === 'out');
    if (!sheet || !node || !port) return null;
    return {
      ...this.placeOf(sheet, node, port.id),
      title: input.title,
      type: outputTypeOf(sheet, { node: node.id, port: port.id }),
      notRun: () => this.notRun(sheet, node, port.id),
    };
  }

  readWindow(
    offset: number,
    length: number
  ): { bytes: Uint8Array; size: number } | RunError | null {
    const from = this.last?.run.bytesOf(this.last.view);
    if (!from) return null;
    const read = (at: number, count: number) => {
      const { reply, bytes } = bineyeHost.window(from.node, from.port, at, count);
      return { reply: JSON.parse(reply) as WindowReply, bytes: new Uint8Array(bytes) };
    };
    const first = read(offset, length);
    // A value still being made says its size once it's whole: a window past its end waits for that
    const sized =
      first.reply.size !== undefined && first.reply.size < 0 ? read(PAST_END, PAST_END) : first;
    const failed = [first, sized].find(({ reply }) => !reply.ok || reply.outcome !== 'value');
    if (failed) {
      if (failed.reply.outcome === 'outOfTime')
        return { key: 'cli.output.outOfTime', text: say('cli.output.outOfTime') };
      const error = runError(failed.reply.error ?? { code: failed.reply.outcome ?? '' }, from.node);
      return withText(this.last?.sheet ?? { nodes: [], edges: [] }, error, this.refOf);
    }
    return { bytes: first.bytes, size: sized.reply.size ?? first.bytes.length };
  }

  digest(): string | null {
    const from = this.last?.run.bytesOf(this.last.view);
    if (!from) return null;
    const id = probePrefix(`digest-${++digests}`) + 'sha256';
    engineCommand({
      cmd: 'edit',
      edit: {
        addNode: {
          id,
          type: 'op',
          op: DIGEST_OP,
          opVersion: specOf(DIGEST_OP)?.version,
          params: { variant: 'sha256' },
          wires: [{ from: `${from.node}.${from.port}`, to: `${id}.in` }],
        },
      },
    });
    try {
      const { reply, bytes } = bineyeHost.window(id, 'out', 0, 64);
      const read = JSON.parse(reply) as WindowReply;
      return read.ok && read.outcome === 'value' && bytes.byteLength === 32
        ? bytesToHex(new Uint8Array(bytes))
        : null;
    } finally {
      engineCommand({ cmd: 'edit', edit: { removeNode: id } });
    }
  }

  close(): void {
    for (const file of this.opened.splice(0)) bineyeHost.releaseFile(file);
    this.embedded.close();
  }

  private readonly reportSources = {
    value: (id: string) => this.sources.values.get(id),
    name: (id: string) => {
      const name = (this.refs.get(id) as { name?: unknown } | undefined)?.name;
      return typeof name === 'string' ? name : undefined;
    },
  };

  private inputOf(sheet: ReadSheet, node: InputNode): DocumentInput {
    const ref = 'source' in node && node.source !== null ? this.refs.get(node.source) : undefined;
    const input: DocumentInput = {
      ...this.placeOf(sheet, node),
      title: kindTitle(node.kind),
      type: portsOf(node)[0].type,
      ...(node.kind === 'file' ? { onlyFile: true as const } : {}),
      ...(node.kind === 'input.list' ? { isList: true as const } : {}),
      saved: () => savedValue(node, ref),
      give: async given => {
        const { node: next, value } = await givenInput(node, ref, given);
        const current = this.sheets.get(sheet.id) ?? sheet;
        if (!value) {
          this.sheets.set(sheet.id, withNode(current, next));
          return;
        }
        // A source of its own: others may read the one in the document
        const source = `${GIVEN}${sheet.id}/${node.id}`;
        this.sources.values.set(source, value);
        this.sheets.set(sheet.id, withNode(current, { ...next, source } as InputNode));
        if (input.isList) this.lists.push(input);
      },
    };
    return input;
  }

  private placeOf(sheet: ReadSheet, node: BmUiNode, port?: string) {
    const name = port === undefined ? givenName(node) : undefined;
    return {
      sheet: sheet.displayName,
      sheetId: sheet.id,
      ...(name === undefined ? {} : { name }),
      id: node.id,
      ...(port === undefined ? {} : { port }),
      ref: `${sheet.id}/${node.id}${port === undefined ? '' : `.${port}`}`,
    };
  }

  private outputsOf(sheet: ReadSheet, node: BmUiNode): Output[] {
    const title = kindTitleOf(node, this.refOf);
    const found: Output[] = [];
    if (node.kind.startsWith('monitor.') || (node.kind === 'opaque' && givenName(node))) {
      const edge = edgeTo(sheet.edges, { node: node.id, port: MONITOR_IN });
      found.push({
        ...this.placeOf(sheet, node),
        title,
        ...(edge && SHOWS_INPUT.has(node.kind) ? { type: wireType(sheet, edge) } : {}),
        ...(ANSWERS.has(node.kind) ? { type: answerType(node.kind) } : {}),
        ...(node.kind === 'monitor.check' ? { isCheck: true as const } : {}),
        notRun: () => this.notRun(sheet, node),
      });
    }
    const reply = isRequestNode(node) && node.source && readStoredReply(this.refs.get(node.source));
    const given = reply && 'reply' in reply ? storedPorts(reply.reply) : null;
    if (!GIVES_VALUES.has(node.kind) && !given) return found;
    const ports = portsOf(node).filter(
      ({ id, direction }) => direction === 'out' && (!given || given.has(id))
    );
    for (const { id: port } of ports) {
      const label = ports.length > 1 || found.length ? portTitle(node, port) : undefined;
      found.push({
        ...this.placeOf(sheet, node, port),
        title: label ? `${title}: ${label}` : title,
        type: outputTypeOf(sheet, { node: node.id, port }),
        notRun: () => this.notRun(sheet, node, port),
      });
    }
    return found;
  }

  /** Why a view or an output can't be worked out here, by the sheet alone */
  private notRun(
    sheet: ReadSheet,
    node: BmUiNode,
    port?: string
  ): ReturnType<DocumentOutput['notRun']> {
    if (port === undefined && ANSWERS.has(node.kind)) {
      // Each value wired into it
      for (const edge of sheet.edges.filter(({ to }) => to.node === node.id)) {
        const from = wireSource(sheet, edge);
        const needs = from && pageNodeBefore(nodesBefore(this.anyGraph(sheet), specOf, from));
        if (needs) return this.needsPage(sheet, node, needs);
      }
      return null;
    }
    if (port === undefined && !SHOWS_INPUT.has(node.kind)) return pageKind(node, this.titleIn);
    const edge = edgeTo(sheet.edges, { node: node.id, port: MONITOR_IN });
    const from = port === undefined ? edge && wireSource(sheet, edge) : { node: node.id, port };
    if (!from) return null;
    const needs = pageNodeBefore(nodesBefore(this.anyGraph(sheet), specOf, from));
    return needs === undefined ? null : this.needsPage(sheet, node, needs);
  }

  private readonly titleIn = (node: BmUiNode) => kindTitleOf(node, this.refOf);

  private needsPage(sheet: ReadSheet, node: BmUiNode, needs: string) {
    const needed = nodeIn(sheet.nodes, needs);
    return {
      kind: node.kind === 'opaque' ? pageKind(node, this.titleIn).kind : node.kind,
      text: say('cli.notRun.needs', { title: needed ? titleOf(needed, this.refOf) : needs }),
      needs,
    };
  }

  private readonly graphs = new Map<string, ReturnType<typeof projectGraph>>();

  /** A sheet's graph whatever its sources hold: only what is wired to what counts */
  private anyGraph(sheet: ReadSheet) {
    const known = this.graphs.get(sheet.id);
    if (known) return known;
    const graph = {
      ...projectGraph(sheet, () => ({ hex: '' })),
      ...(sheet.chains ? { chains: sheet.chains.graph } : {}),
    };
    this.graphs.set(sheet.id, graph);
    return graph;
  }

  private async loadSources(sheet: ReadSheet): Promise<void> {
    const { values, unread, replies } = this.sources;
    const loading = loadChainTexts(definitionsIn(this.chains));
    if (loading && sheet.chains) {
      await loading;
      // Every sheet has these graphs
      Object.assign(sheet.chains.graph, chainGraphs(this.chains));
    }
    // A Report's pictures are sources of the document, on no node
    const ids = sheet.nodes.flatMap(node =>
      node.kind === 'monitor.report'
        ? node.images.map(image => image.source)
        : 'source' in node && !isRequestNode(node) && node.source !== null
          ? [node.source]
          : []
    );
    for (const node of sheet.nodes) {
      if (!isRequestNode(node) || !node.source || replies.has(node.source)) continue;
      const { source } = node;
      replies.set(source, await replyValues(this.refs.get(source), this.embedded));
    }
    for (const id of ids) {
      const ref = this.refs.get(id);
      if (!ref || values.has(ref.id) || unread.has(ref.id)) continue;
      const value = await sourceValue(ref, this.embedded, this.opened);
      if ('key' in value) unread.set(ref.id, value);
      else values.set(ref.id, value);
    }
  }

  private readonly secretOf = (name: string) => this.secretValues.get(name);

  check(): void {
    for (const input of this.lists) {
      const sheet = this.sheets.get(input.sheetId);
      const node = sheet && nodeIn(sheet.nodes, input.id);
      if (!sheet || !node) continue;
      try {
        // The list alone: nothing else on the sheet can stop it
        new SheetRun({ ...sheet, nodes: [node], edges: [] }, this.sources, this.secretOf);
        settleValue({ node: node.id, port: FILE_OUT });
      } catch (error) {
        if (!(error instanceof ValueError)) throw error;
        // The results say it
        if (error.error.key === OUT_OF_TIME.key) return;
        throw new ValueProblem(withText(sheet, error.error, this.refOf).text ?? '', input);
      }
    }
  }

  async run(
    outputs: readonly DocumentOutput[],
    answered?: (output: DocumentOutput, answer: RunOutput | NotRun) => void | Promise<void>
  ): Promise<(RunOutput | NotRun)[]> {
    const answers = new Map<DocumentOutput, RunOutput | NotRun>();
    this.lacking.clear();
    const answer = async (output: DocumentOutput, given: RunOutput | NotRun) => {
      answers.set(output, given);
      await answered?.(output, given);
    };
    for (const [id, sheet] of this.sheets) {
      const asked = outputs.filter(({ sheetId }) => sheetId === id);
      if (asked.length) await this.runSheet(sheet, asked, answer);
    }
    return outputs.flatMap(output => answers.get(output) ?? []);
  }

  /** The engine holds one sheet at a time */
  private async runSheet(
    sheet: ReadSheet,
    asked: readonly DocumentOutput[],
    answer: (output: DocumentOutput, given: RunOutput | NotRun) => Promise<void>
  ): Promise<void> {
    const views = new Map<DocumentOutput, BmUiNode>();
    const withViews: ReadSheet = { ...sheet, nodes: [...sheet.nodes], edges: [...sheet.edges] };
    const taken = new Set(sheet.nodes.map(node => node.id));
    for (const output of asked) {
      const { id, port } = output;
      const node = nodeIn(sheet.nodes, id);
      if (!node) continue;
      if (port === undefined) {
        views.set(output, node);
        continue;
      }
      const view = viewOf(freeId(taken, `${id}-${port}`));
      withViews.nodes.push(view);
      withViews.edges.push({
        from: { node: id, port },
        to: { node: view.id, port: MONITOR_IN },
      });
      views.set(output, view);
    }
    const runs = [...views].filter(([, { kind }]) => SHOWS_INPUT.has(kind) || ANSWERS.has(kind));
    let run: SheetRun | undefined;
    let refused: RunError | undefined;
    if (runs.length) {
      await this.loadSources(sheet);
      try {
        run = new SheetRun(withViews, this.sources, this.secretOf);
      } catch (error) {
        if (!(error instanceof EngineRefusal)) throw error;
        refused = runError(error.error);
      }
    }
    const secrets = secretsOn(sheet);
    // The answer too: it may be written into a file, which reads the value
    for (const [output, view] of views)
      await showing(this.shownOutputs.has(output) ? secrets : [], () =>
        this.answerView(sheet, output, view, run ?? { refused }, answer)
      );
  }

  private async answerView(
    sheet: ReadSheet,
    output: DocumentOutput,
    view: BmUiNode,
    run: SheetRun | { refused: RunError | undefined },
    answer: (output: DocumentOutput, given: RunOutput | NotRun) => Promise<void>
  ): Promise<void> {
    const at = namedNode(output);
    const answering = ANSWERS.has(view.kind);
    if (!SHOWS_INPUT.has(view.kind) && !answering)
      return answer(output, { ...at, ...pageKind(view, this.titleIn) });
    const type = answering ? { type: answerType(view.kind) } : {};
    if ('refused' in run)
      return answer(output, {
        ...at,
        ...type,
        ...this.withTexts(sheet, view.id, output.id, { error: run.refused }),
      });
    const given: Answered = answering
      ? await run.answerOf(view as AnswerView, this.reportSources)
      : run.valueOf(view);
    if ('needs' in given && given.needs !== undefined)
      return answer(output, { ...at, ...this.needsPage(sheet, view, given.needs) });
    if ('secrets' in given) {
      const secrets = sheetSecrets(sheet);
      const names = given.secrets.flatMap(id => secrets.get(id)?.name ?? []);
      const covered = [...new Set(names)].sort();
      return answer(output, {
        ...at,
        ...(given.type ? { type: given.type } : {}),
        ...type,
        covered,
      });
    }
    const value = given as Partial<RunOutput>;
    if (!value.error) this.hearLacks(sheet, run, view);
    // Before it's answered: the answer may be written into a file at once, by `writeRaw`
    if (!answering) this.last = { sheet, run, view, shown: shownSecrets() };
    const from = answering ? null : run.bytesOf(view);
    return answer(output, {
      ...at,
      ...(from ? { source: `${sheet.id}/${from.node}:${from.port}` } : {}),
      ...type,
      ...this.withTexts(sheet, view.id, output.id, value),
      ...(output.port === undefined && !answering ? await shownText(view, value) : {}),
    });
  }

  /** The sentences of a result, on the nodes the document has */
  private withTexts(
    sheet: ReadSheet,
    view: string,
    node: string,
    given: Partial<RunOutput>
  ): Partial<RunOutput> {
    const { error, stoppedAt, ...value } = given;
    const stopped = stoppedAt?.node === undefined ? undefined : nodeIn(sheet.nodes, stoppedAt.node);
    return {
      ...value,
      ...(stoppedAt
        ? {
            stoppedAt: { ...stoppedAt, ...(stopped ? { nodeTitle: this.titleIn(stopped) } : {}) },
          }
        : {}),
      ...(error
        ? { error: withText(sheet, error.node === view ? { ...error, node } : error, this.refOf) }
        : {}),
    };
  }

  writeRaw(
    name: string,
    result: RunOutput,
    into?: { output: string; file: string }
  ): RunError | null {
    const { type = '' } = result;
    const from = this.last?.run.bytesOf(this.last.view);
    const shown = this.last?.shown;
    const said = (
      key: 'cli.output.rawRecord' | 'cli.output.rawImage' | 'cli.output.rawType',
      values: object
    ) => ({
      key,
      values: { name, ...values },
      text: say(key, { name, ...values }),
    });
    if (type === 'record' && (!from || result.summary)) return said('cli.output.rawRecord', {});
    // Into a file, an image is a PNG, as the app saves it
    if (type === 'image' && !into) return said('cli.output.rawImage', {});
    if (!from || (type !== 'record' && type !== 'image' && type !== 'bytes' && type !== 'text'))
      return said('cli.output.rawType', { type });
    const reply = JSON.parse(
      into
        ? bineyeHost.writeOutputValue(into.output, from.node, from.port, shown)
        : bineyeHost.writeValue(from.node, from.port, shown)
    ) as { ok: boolean; outcome?: string; error?: EngineError; failure?: string };
    if (reply.failure && into) return fileError(reply.failure, into.file);
    if (reply.ok && reply.outcome === 'value') return null;
    if (reply.outcome === 'outOfTime')
      return { key: 'cli.output.outOfTime', text: say('cli.output.outOfTime') };
    const error = runError(reply.error ?? { code: reply.outcome ?? '' }, from.node);
    const { text = error.key } = withText(
      this.last?.sheet ?? { nodes: [], edges: [] },
      error,
      this.refOf
    );
    return { ...error, text: say('cli.output.stopped', { name, text }) };
  }
}

type Output = DocumentOutput;

/** These nodes, and every one that something wired to them comes from */
function withBefore(edges: readonly BmEdge[], ids: readonly string[]): ReadonlySet<string> {
  const found = new Set(ids);
  for (const id of found)
    for (const { from, to } of edges) if (to.node === id) found.add(from.node);
  return found;
}

interface WindowReply {
  ok: boolean;
  outcome?: string;
  size?: number;
  error?: EngineError;
}

/** The op a value's SHA-256 comes from: the engine's own, native or wasm */
const DIGEST_OP = 'hash.sha2.digest';
let digests = 0;

function namedNode({ sheet, sheetId, name, id, port }: NamedNode): NamedNode {
  return {
    sheet,
    sheetId,
    ...(name === undefined ? {} : { name }),
    id,
    ...(port === undefined ? {} : { port }),
  };
}

/** An id none of `taken` is, which it then is */
function freeId(taken: Set<string>, wanted: string): string {
  let id = wanted;
  while (taken.has(id)) id += '-';
  taken.add(id);
  return id;
}

/** What a Check, a Diff, an Entropy view or a Report gives: an answer of its own kind */
function answerType(kind: BmUiNode['kind']): string {
  return kind.slice('monitor.'.length);
}

/** A node that only the app's page, or a newer BinEye, works out */
function pageKind(
  node: BmUiNode,
  titleIn: (node: BmUiNode) => string
): { kind: string; text: string } {
  return {
    kind: node.kind === 'opaque' ? opaqueKind(node.raw) : node.kind,
    text:
      node.kind === 'opaque'
        ? say('cli.notRun.newer')
        : say('cli.notRun.page', { title: titleIn(node) }),
  };
}

/** The document a manifest's text is, its embedded bytes read where `embedded` says */
export function bitsMixerDocument(manifest: string, embedded: Embedded): OpenDocument {
  registerOpTexts();
  const parsed = parseManifest(manifest, { isEffectOp });
  if (!parsed.success) {
    embedded.close();
    throw new DocumentError(manifestError(parsed.error));
  }
  const { sheets, sources, chains, variables } = fromManifest(parsed.manifest);
  const { id, secrets } = parsed.manifest;
  return new BitsMixerDocument(id, sheets, sources, chains, embedded, secrets, variables);
}

/** Opens one that the host has open; throws a `DocumentError` when it can't be read */
export function openBitsMixer(file: string, path: string, doc = DOC): OpenDocument {
  registerOpTexts();
  const embedded = new FileEmbedded(file, path, doc);
  return bitsMixerDocument(embedded.manifest, embedded);
}
