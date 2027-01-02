/**
 * What Collapse asks of a sheet's rules (collapse.ts `CollapseEnv`), for the page's *Collapse into
 * a chain* and an agent's `save_chain` alike: the types of ports, the new chain's definition, and
 * the values its Chain inputs start with. What only a page has, the nodes' drawn sizes and the
 * words of a refusal, is given.
 */
import type {
  ChainDoc,
  ChainInputNodeDoc,
  InlineDataDoc,
  SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { constantFits, InlineDataSchema, isEmbedded } from '@shared/format/bitsmixer/schema';
import { bytesInText, CHAIN_CONSTANT_MAX_BYTES, hashChain } from '@shared/format/bitsmixer/chains';
import { newChainId } from '@shared/tools/bitsmixer/chain-edit';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { opText } from '@shared/tools/bitsmixer/ops';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import {
  floatPattern,
  floatText,
  isFloatText,
  numberInputInteger,
} from '@shared/tools/bitsmixer/projection/number-input';
import type { FlowSheet } from '@shared/tools/bitsmixer/projection/ports';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { Wired } from '@shared/tools/bitsmixer/param-rows';
import { bytesToHex, hexToBytes } from '@shared/utils/hex';
import { definitionBody } from './chain-sheet';
import { UNKNOWN, type CollapseEnv, type CollapseSheet } from './collapse';
import { inlineRef } from './input-value';
import { estimatedSize } from './node-sizes';
import { outputTypeOf, portsOf, typeKnown } from './wires';

/**
 * A source of the sheet: its value's bytes as hex where it has them, and the bytes a picture
 * captured in the page holds
 */
export interface HeldSource {
  ref: SourceDoc;
  hex?: string;
  captured?: Uint8Array;
}

const isInlineData = (ref: SourceDoc): ref is InlineDataDoc =>
  ref.kind === 'data' && ref.mode === 'inline';

/**
 * A chain counts a text in UTF-8, where it can be longer than the Input's bytes: past the limit
 * those are kept as hex, and the editor shows the same text
 */
function withinLimit(ref: InlineDataDoc): InlineDataDoc {
  if (ref.form !== 'text' || bytesInText(ref.value) <= CHAIN_CONSTANT_MAX_BYTES) return ref;
  const bytes = inlineBytes(ref);
  if (!bytes || bytes.length > CHAIN_CONSTANT_MAX_BYTES) return ref;
  return { ...ref, kindVersion: 1, form: 'hex', value: bytesToHex(bytes), view: 'text' };
}

/**
 * A source as a chain keeps it: embedded data whose bytes are at hand travels inline, as it's
 * shown. A text's encoding has to be loaded (`loadEncoding`), else it travels as hex
 */
export function chainSource({ ref, hex, captured }: HeldSource): SourceDoc {
  if (isInlineData(ref)) return withinLimit(ref);
  if (ref.kind !== 'data' || !isEmbedded(ref)) return ref;
  const bytes = captured ?? (hex === undefined ? undefined : hexToBytes(hex));
  return bytes ? withinLimit(inlineRef(ref.id, bytes, lookOf(ref), { name: ref.name })) : ref;
}

/** The most bytes a text has for one of its UTF-8 */
function mostPerByte(encoding: string): number {
  const { kind, unit = 1 } = encodingOf(encoding) ?? {};
  if (kind === 'iso-2022-jp') return 3;
  return kind === 'gb18030' || kind === 'euc-jp' ? 2 : unit;
}

/** Shorter values are taken as they are */
const SHORT_BYTES = 256;

/**
 * Sources to tell whether a chain can be made of them: long values aren't converted, nor read from
 * the document, for a few digits stand for each. `sizeOf` tells how many bytes a chain counts for
 * those (`ChainReadOptions`)
 */
export function measuredSources() {
  const sizes = new Map<string, number>();
  // `randomUUID` isn't in the command-line program (headless/globals.ts)
  const mark = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  /** Digits that no value has, which are both a text and hex */
  const standIn = (bytes: number): string => {
    const value = `${mark}${sizes.size.toString(16).padStart(8, '0')}`;
    sizes.set(value, bytes);
    return value;
  };

  /**
   * The source with its value's digits. One that isn't inline counts as long as its text at least
   * is; one that is too long whatever it holds stays as it is, and so does one that is short
   */
  function measured(
    source: HeldSource,
    size: number | null,
    max = CHAIN_CONSTANT_MAX_BYTES
  ): HeldSource {
    const { ref } = source;
    if (ref.kind !== 'data' || size === null) return source;
    const isInline = isInlineData(ref);
    if (isInline && size <= SHORT_BYTES) return source;
    if (!isInline && !isEmbedded(ref)) return source;
    const { mode, encoding } = lookOf(ref);
    const isText = isInline ? ref.form === 'text' : mode === 'text';
    let counted = size;
    if (isText && isInline) counted = textSize(ref);
    else if (isText) counted = Math.ceil(size / mostPerByte(encoding));
    // As `withinLimit` does, whichever form the chain takes
    if (counted > max && size <= max) counted = size;
    if (counted > max && !isInline) return source;
    const bytes = standIn(size);
    const { id } = ref;
    return {
      ref: {
        ...{ id, kind: 'data', kindVersion: 1, mode: 'inline' },
        ...(isText
          ? { form: 'text', encoding, value: standIn(counted) }
          : { form: 'hex', value: bytes }),
      },
      hex: bytes,
    };
  }

  return { measured, sizeOf: (value: string) => sizes.get(value) };
}

const textSizes = new WeakMap<InlineDataDoc, number>();

function textSize(ref: InlineDataDoc): number {
  let size = textSizes.get(ref);
  if (size === undefined) textSizes.set(ref, (size = bytesInText(ref.value)));
  return size;
}

/**
 * A new chain's first version from its sheet: a document chain under a new id, named `name`, its
 * Inputs' sources its own (by `localIds`, the sheet's id to the definition's), its viewport on its
 * nodes
 */
export function newDefinition(
  inner: CollapseSheet,
  name: string,
  sourceOf: (id: string) => SourceDoc | undefined,
  localIds: ReadonlyMap<string, string> = new Map(),
  id: string = newChainId()
): ChainDoc {
  const x = 80 - Math.min(...inner.nodes.map(n => n.x));
  const y = 60 - Math.min(...inner.nodes.map(n => n.y));
  const template = {
    id,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name },
    inputs: [],
    outputs: [],
    params: [],
    pair: null,
    sheet: { nodes: [], edges: [] },
    sources: [],
    view: { zoom: 1, pan: { x, y } },
  } as unknown as ChainDoc;
  const refs: SourceDoc[] = [];
  for (const source of new Set(inner.nodes.flatMap(nodeSources))) {
    const ref = sourceOf(source);
    if (ref) refs.push(ref);
  }
  const body = definitionBody(template, { ...inner, viewport: { x, y, zoom: 1 } }, refs, localIds);
  return { ...body, hash: hashChain(body), history: [] };
}

/** The type a node's output gives, `UNKNOWN` when this build can't tell */
export function knownTypeOf(sheet: FlowSheet, from: { node: string; port: string }): string {
  return typeKnown(sheet, from) ? outputTypeOf(sheet, from) : UNKNOWN;
}

/** The type an input port of a node takes; undefined for a port this build doesn't know */
export function portTypeOf(node: BmUiNode, port: string): string | undefined {
  return portsOf(node).find(p => p.id === port && p.direction === 'in')?.type;
}

/** An output's label, as a named input made from it is named; else the node's title */
export function outputLabelOf(
  node: BmUiNode,
  port: string,
  nodeTitle: (node: BmUiNode) => string
): string {
  if (node.kind === 'op') {
    const label = opText(node.op, `ports.${port}.label`);
    if (label && label !== `ports.${port}.label`) return label;
  }
  if (node.kind === 'chain') {
    const out = node.definition.sheet.nodes.find(n => n.type === 'chainOutput' && n.port === port);
    if (typeof out?.name === 'string')
      return chainPortLabel(node.definition, { port, name: out.name });
  }
  if (node.kind === 'monitor.tree') {
    const pin = node.pins.find(p => p.id === port);
    if (pin?.name) return pin.name;
  }
  if (node.kind === 'variables') {
    const variable = node.definition?.variables.find(({ id }) => id === port);
    if (variable) return variable.name;
  }
  return nodeTitle(node);
}

export interface CollapseFacts {
  /** The instance's id on the sheet */
  instanceId: string;
  name: string;
  /** The sheet's sources, by id */
  sourceOf: (id: string) => HeldSource | undefined;
  /** The sheet's source ids to the definition's, inside a definition shown */
  localIds?: ReadonlyMap<string, string>;
  promoted?: CollapseEnv['promoted'];
  typeWords: CollapseEnv['typeWords'];
  nodeTitle: CollapseEnv['nodeTitle'];
  /** A node's size as it's drawn, where it is; else it's estimated */
  measured?: (node: BmUiNode, wired: Wired) => ReturnType<typeof estimatedSize> | null | undefined;
  wholeSheet?: CollapseEnv['wholeSheet'];
}

/** Collapse's environment for a sheet */
export function collapseEnv({
  instanceId,
  name,
  sourceOf,
  localIds = new Map(),
  promoted,
  typeWords,
  nodeTitle,
  measured,
  wholeSheet,
}: CollapseFacts): CollapseEnv {
  return {
    outputTypeOf: knownTypeOf,
    portTypeOf,
    typeWords,
    portLabel: (node, port) => outputLabelOf(node, port, nodeTitle),
    nodeTitle,
    instanceId,
    promoted,
    wholeSheet,
    define: inner =>
      newDefinition(
        inner,
        name,
        id => {
          const source = sourceOf(id);
          return source && chainSource(source);
        },
        localIds
      ),
    sizeOf: (node, wired) =>
      measured?.(node, wired) ?? estimatedSize(node, { sourceOf: id => sourceOf(id)?.ref, wired }),
    infer: {
      inputValue(node): ChainInputNodeDoc['default'] | null {
        if (node.kind === 'input.number') {
          const numberReading = {
            bits: node.bits,
            signed: node.signed,
            ...(node.widthChosen && { widthChosen: true }),
          };
          const value = isFloatText(node.text)
            ? Object.is(Number(node.text), -0)
              ? '-0.0'
              : floatText(floatPattern(node.text))
            : numberInputInteger(node).toString();
          return { form: 'number', value, numberReading };
        }
        const source = sourceOf(node.source);
        if (!source) return undefined;
        const inline = InlineDataSchema.safeParse(chainSource(source));
        if (!inline.success) return null;
        const { form, value, encoding } = inline.data;
        if (node.kind === 'input.list') {
          if (form !== 'text') return null;
          const { mark, group, as } = node;
          const constant: NonNullable<ChainInputNodeDoc['default']> = {
            form: 'list',
            value,
            ...(node.itemType === 'number' ? { listReading: { mark, group, as } } : {}),
          };
          const type = `list<${node.itemType}>` as const;
          return constantFits(type, constant) ? constant : null;
        }
        if (form === 'text' && (!encoding || encoding === 'utf-8')) return { form, value };
        if (source.hex !== undefined) return { form: 'hex', value: source.hex };
        const bytes = inlineBytes(inline.data);
        return bytes ? { form: 'hex', value: bytesToHex(bytes) } : null;
      },
      outputPorts: node =>
        node.kind === 'op' || node.kind === 'chain' || node.kind === 'monitor.report'
          ? portsOf(node)
              .filter(p => p.direction === 'out')
              .map(p => p.id)
          : [],
    },
  };
}
