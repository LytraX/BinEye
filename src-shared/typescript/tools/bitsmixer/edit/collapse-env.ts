/**
 * What Collapse asks of a sheet's rules (collapse.ts `CollapseEnv`), for the page's *Collapse into
 * a chain* and an agent's `save_chain` alike: the types of ports, the new chain's definition, and
 * the values its Chain inputs start with. What only a page has, the nodes' drawn sizes and the
 * words of a refusal, is given.
 */
import type { ChainDoc, ChainInputNodeDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import { constantFits, InlineDataSchema, isEmbedded } from '@shared/format/bitsmixer/schema';
import { hashChain } from '@shared/format/bitsmixer/chains';
import { newChainId } from '@shared/tools/bitsmixer/chain-edit';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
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
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { bytesToHex } from '@shared/utils/hex';
import { definitionBody } from './chain-sheet';
import { UNKNOWN, type CollapseEnv } from './collapse';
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

/** A source as a chain keeps it: embedded data whose bytes are at hand travels inline */
export function chainSource({ ref, hex: own, captured }: HeldSource): SourceDoc {
  const hex = own ?? (captured && bytesToHex(captured));
  return ref.kind === 'data' && isEmbedded(ref) && hex !== undefined
    ? {
        id: ref.id,
        kind: 'data',
        kindVersion: 1,
        mode: 'inline',
        form: 'hex',
        value: hex,
        name: ref.name,
      }
    : ref;
}

/**
 * A new chain's first version from its sheet: a document chain under a new id, named `name`, its
 * Inputs' sources its own (by `localIds`, the sheet's id to the definition's), its viewport on its
 * nodes
 */
export function newDefinition(
  inner: { nodes: BmUiNode[]; edges: BmEdge[] },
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
  return nodeTitle(node);
}

/** A node's size for placing a chain's ports round it, before it is measured: an Input's with its footer */
export function sizeInChain(node: BmUiNode): { width: number; height: number } {
  const size = estimatedSize(node);
  return node.kind === 'input' || node.kind === 'input.list'
    ? { width: node.width ?? size.width, height: (node.height ?? size.height) + 60 }
    : size;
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
  sizeOf: NonNullable<CollapseEnv['sizeOf']>;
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
  sizeOf,
}: CollapseFacts): CollapseEnv {
  return {
    outputTypeOf: knownTypeOf,
    portTypeOf,
    typeWords,
    portLabel: (node, port) => outputLabelOf(node, port, nodeTitle),
    nodeTitle,
    instanceId,
    promoted,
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
    sizeOf,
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
        const inline = InlineDataSchema.safeParse(source.ref);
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
