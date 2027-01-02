/** A Words document as the commands see it */
import { sidesOf } from '../../domain/wire-sides';
import {
  parseDocument,
  type CalculatorSheetV2,
  type DocumentReadError,
  type NumberSheetV2,
} from '../../format/words';
import type { CalculatorNode } from '../../tools/words/domain/nodes';
import { givenName } from '../../tools/words/domain/node-names';
import { computeNodeValues, type ComputedValue } from '@shared/tools/words/node-values';
import { shownValue } from '@shared/tools/words/document-values';
import { isKind, kindName, modelOf } from '@shared/tools/words/node-types/models';
import { nodeSettings, settingValues } from '@shared/tools/words/edit/node-settings';
import { wordsDrawing } from '@shared/tools/words/edit/node-drawing';
import { typeIdOf } from '@shared/tools/words/node-types/type-ids';
import { unnamedTitle } from '@shared/tools/words/node-titles';
import { isValueNumberNode } from '@shared/tools/words/node-types/number/model';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import { floatText } from '@shared/utils/float/text';
import { framesOf } from '../frames';
import type { DocumentGraph, DocumentInput, DocumentOutput, OpenDocument } from '../document';
import {
  DocumentError,
  jsonFloat,
  jsonInteger,
  type NamedNode,
  type NotRun,
  type OutputValue,
  type RunError,
  type RunOutput,
} from '../output';
import { say } from '../texts';
import { givenNumber, givenSheet, givenSwitch, savedNumber } from './inputs';

/** What a monitor with nothing on its input says */
const NO_INPUT = 'tools.words.nodes.monitorEmpty.noValue';

function valueFields({ value, bits, signed, float }: NonNullable<ComputedValue>): OutputValue {
  const hex = value.toString(16).padStart(Math.ceil(bits / 4), '0');
  if (!float) {
    const number = jsonInteger(signed ? BigInt.asIntN(bits, value) : value);
    return { type: 'number', number, bits, signed, hex };
  }
  const { text } = floatText(value, FLOAT_FORMATS[float]);
  // A wider format than a JSON number keeps its digits as text
  const number = bits <= 64 ? jsonFloat(Number(text)) : text;
  return { type: 'number', number, bits, float, hex };
}

/** The key and values of the sentence the app shows */
function readingError(error: DocumentReadError): RunError {
  const key = (name: string) => `messages.document.load.${name}`;
  const tool = say('cli.product');
  if (error.code === 'newerVersion')
    return { key: key(error.code), values: { version: String(error.version), tool } };
  if (error.code !== 'invalidValue') return { key: key(error.code), values: { tool } };
  const { sheet, node } = error;
  return node === undefined
    ? { key: key('invalidSheetValue'), values: { sheet: sheet.displayName } }
    : { key: key('invalidNodeValue'), values: { sheet: sheet.displayName, node }, node };
}

class WordsDocument implements OpenDocument {
  readonly id = '';
  readonly inputs: readonly DocumentInput[];
  readonly outputs: readonly DocumentOutput[];
  readonly secrets = [];
  readonly keptSecrets = null;
  private readonly numbers = new Map<string, NumberSheetV2>();
  private readonly nodes = new Map<string, CalculatorNode[]>();

  constructor(
    private readonly sheets: readonly (NumberSheetV2 | CalculatorSheetV2)[],
    private readonly text: string,
    private readonly readAgain: () => string | null
  ) {
    this.reset();
    this.inputs = sheets.flatMap(sheet =>
      sheet.type === 'number'
        ? [this.sheetInput(sheet)]
        : this.nodesOf(sheet).flatMap(node => this.nodeInput(sheet, node) ?? [])
    );
    this.outputs = sheets.flatMap(sheet =>
      sheet.type === 'number'
        ? []
        : this.nodesOf(sheet).flatMap(node => this.outputsOf(sheet, node))
    );
  }

  reset(): void {
    this.numbers.clear();
    this.nodes.clear();
    for (const sheet of this.sheets)
      if (sheet.type === 'number') this.numbers.set(sheet.id, sheet);
      else this.nodes.set(sheet.id, sheet.nodes as CalculatorNode[]);
  }

  openSecrets(): Promise<never> {
    return Promise.reject(new Error('it keeps no secrets'));
  }

  giveSecrets(): void {
    // It has no Secret
  }

  secretsBefore(): [] {
    return [];
  }

  close(): void {
    // It was read whole: the program holds nothing of it
  }

  release(): void {
    // Nor between calls
  }

  reopen(): boolean {
    return this.readAgain() === this.text;
  }

  readWindow(): null {
    return null;
  }

  digest(): null {
    return null;
  }

  inputValue(): null {
    return null;
  }

  lacks(): [] {
    return [];
  }

  damaged(): [] {
    return [];
  }

  graph(): DocumentGraph {
    return {
      sheets: this.sheets.map(sheet => {
        if (sheet.type === 'number')
          return { id: sheet.id, name: sheet.displayName, kind: 'number', nodes: [], wires: [] };
        const all = this.nodesOf(sheet);
        const drawing = wordsDrawing(all, sheet.edges, this.numbers);
        const nodes = all.map(node => {
          const name = givenName(node);
          const { id, x, y, ...value } = node;
          const type = typeIdOf(node);
          // A Number's own value is among the inputs, where the document's values are asked for
          const params = settingValues(nodeSettings(node, undefined, this.numbers));
          const linked = this.numbers.get(String(params.link));
          if (linked) params.link = linked.displayName;
          return {
            id,
            kind: type ?? kindName(node),
            title: unnamedTitle(node),
            ...(name === undefined ? {} : { name }),
            ...(type === undefined ? { value } : {}),
            ...(Object.keys(params).length ? { params } : {}),
            x,
            y,
            ...drawing.size(node),
          };
        });
        return {
          id: sheet.id,
          name: sheet.displayName,
          kind: 'calculator',
          nodes,
          ...framesOf(sheet.frames, nodes),
          wires: sheet.edges.map(edge => ({
            from: { node: edge.from.node, port: edge.from.port },
            to: { node: edge.to.node, port: edge.to.port },
            ...sidesOf(edge),
          })),
        };
      }),
      chains: [],
    };
  }

  private nodesOf(sheet: CalculatorSheetV2): CalculatorNode[] {
    return this.nodes.get(sheet.id) ?? [];
  }

  /** A number sheet is an input by itself, and always has a name */
  private sheetInput(sheet: NumberSheetV2): DocumentInput {
    const { id, displayName } = sheet;
    return {
      sheet: displayName,
      sheetId: id,
      name: displayName,
      id,
      ref: id,
      isSheet: true,
      title: say('cli.describe.numberSheet'),
      type: 'number',
      saved: () => savedNumber(sheet),
      give: given => {
        this.numbers.set(id, givenSheet(sheet, given));
        return Promise.resolve();
      },
    };
  }

  private nodeInput(sheet: CalculatorSheetV2, node: CalculatorNode): DocumentInput | undefined {
    const set = (next: CalculatorNode) => {
      this.nodes.set(
        sheet.id,
        this.nodesOf(sheet).map(n => (n.id === node.id ? next : n))
      );
      return Promise.resolve();
    };
    const place = { ...placeOf(sheet, node), title: unnamedTitle(node) };
    if (isValueNumberNode(node)) {
      return {
        ...place,
        type: 'number',
        saved: () => savedNumber(node),
        give: given => set(givenNumber(node, given)),
      };
    }
    if (isKind(node, 'switch'))
      return {
        ...place,
        type: 'bool',
        saved: () => ({ text: node.on ? 'on' : 'off' }),
        give: given => set(givenSwitch(node, given)),
      };
    return undefined;
  }

  private outputsOf(sheet: CalculatorSheetV2, node: CalculatorNode): DocumentOutput[] {
    const model = modelOf(node);
    if (!model) {
      if (givenName(node) === undefined) return [];
      const title = unnamedTitle(node);
      return [{ ...placeOf(sheet, node), title, notRun: () => newerNode(node) }];
    }
    const output = { title: titleOf(node, this.numbers), type: 'number', notRun: () => null };
    if (node.type === 'monitor') return [{ ...placeOf(sheet, node), ...output }];
    if (isKind(node, 'number') || isKind(node, 'switch') || isKind(node, 'reroute')) return [];
    const ports = model.ports(node).filter(({ type }) => type === 'transmitter');
    return ports.map(({ id }) => ({
      ...placeOf(sheet, node, id),
      ...output,
      ...(ports.length > 1 ? { title: `${output.title}: ${id}` } : {}),
    }));
  }

  check(): void {
    // Every value was read when it was given
  }

  async run(
    outputs: readonly DocumentOutput[],
    answered?: (output: DocumentOutput, answer: RunOutput | NotRun) => void | Promise<void>
  ): Promise<(RunOutput | NotRun)[]> {
    const computed = new Map<string, ReturnType<typeof computeNodeValues>['ports']>();
    const portsOf = (sheet: CalculatorSheetV2) => {
      const known = computed.get(sheet.id);
      if (known) return known;
      const { ports } = computeNodeValues(this.nodesOf(sheet), sheet.edges, this.numbers);
      computed.set(sheet.id, ports);
      return ports;
    };
    const answerOf = (output: DocumentOutput): (RunOutput | NotRun)[] => {
      const { sheetId, id, port, name } = output;
      const sheet = this.sheets.find(s => s.id === sheetId);
      if (!sheet || sheet.type === 'number') return [];
      const node = this.nodesOf(sheet).find(n => n.id === id);
      if (!node) return [];
      const at: NamedNode = {
        sheet: sheet.displayName,
        sheetId,
        ...(name === undefined ? {} : { name }),
        id,
        ...(port === undefined ? {} : { port }),
      };
      const notRun = output.notRun();
      if (notRun) return [{ ...at, ...notRun }];
      const ports = portsOf(sheet).get(id);
      const value = port === undefined ? shownValue(node, ports) : (ports?.get(port) ?? null);
      if (value) return [{ ...at, ...valueFields(value) }];
      const error = { key: NO_INPUT, text: say(NO_INPUT), node: id, nodeTitle: output.title };
      return [{ ...at, error }];
    };
    const all: (RunOutput | NotRun)[] = [];
    for (const output of outputs)
      for (const answer of answerOf(output)) {
        await answered?.(output, answer);
        all.push(answer);
      }
    return all;
  }

  writeRaw(name: string, { type = '' }: RunOutput): RunError {
    const values = { name, type };
    return { key: 'cli.output.rawType', values, text: say('cli.output.rawType', values) };
  }
}

function placeOf(sheet: CalculatorSheetV2, node: CalculatorNode, port?: string) {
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

function titleOf(node: CalculatorNode, numbers: ReadonlyMap<string, NumberSheetV2>): string {
  const linked = isKind(node, 'number') && node.refId ? numbers.get(node.refId) : undefined;
  return unnamedTitle(node, linked?.displayName);
}

const newerNode = (node: CalculatorNode) => ({
  kind: kindName(node),
  text: say('cli.notRun.newer'),
});

/** Throws a `DocumentError` for a text that isn't one */
export function openWords(json: string, readAgain: () => string | null): OpenDocument {
  const parsed = parseDocument(json);
  if (!parsed.success) throw new DocumentError(readingError(parsed.error));
  return new WordsDocument(parsed.document.sheets, json, readAgain);
}
