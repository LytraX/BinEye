/**
 * A port's hover in words (UI.md "Ports"): what it takes or gives, and whether it's wired
 * and from or to what. The shape says the type and the strength says wired; this says both in
 * words, on a node's port and on the picker's glyphs, in the same words:
 * - an input: "Bytes or text in. Not wired." / "Text in. Wired from Decode text.";
 * - an output: "A list of texts out. Wired to Join.";
 * - a parameter: "Length: a number. Not wired: the value typed here is used.";
 * - a port among others on its side says its name first: "Passed: true or false out.".
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import { opText, opTitle, specOf } from '@shared/tools/bitsmixer/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { itemOf, listOf, typing } from '@shared/tools/bitsmixer/list-types';
import {
  converterOf,
  flowOf,
  outputTypeOf,
  portsOf,
  typesTaken,
} from '@shared/tools/bitsmixer/edit/wires';
import { type BmPort } from '@shared/tools/bitsmixer/projection/ports';
import { nodeSpec, templateSlotOf } from '@shared/tools/bitsmixer/projection/template';
import { slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import { passesThrough, typeGiven } from '@shared/tools/bitsmixer/projection/converters';
import { CHECK_FAILURES, CHECK_PASSED } from '@shared/tools/bitsmixer/projection/check';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
} from '@shared/tools/bitsmixer/projection/sheet';
import { MONITOR_IN, type BmSheet, type BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  listed,
  portSentence,
  portSide,
  portWires,
  sentence,
} from '@features/node-canvas/nodes/port-hover';
import type { NodeEntryPort } from '@shared/tools/bitsmixer/node-entries';
import { wireIsEmpty } from '@/bitsmixer/stores/ports';
import { nodeTitle } from './node-look';

const K = 'tools.bitsmixer.ports';

function tr(key: string, values?: Record<string, unknown>): string {
  return i18n.t(`${K}.${key}` as TranslationKey, values ?? {});
}

/**
 * A type in a hover's words: "bytes", "a number", "true or false", "a list of texts", "a list of
 * true or false"
 */
export function hoverType(type: string): string {
  const item = itemOf(type);
  if (item) {
    const plural = i18n.t(`tools.bitsmixer.types.plural.${item}`, { defaultValue: item });
    return tr('types.listOf', { items: tr(`types.items.${item}`, { defaultValue: plural }) });
  }
  return tr(`types.${type}`, { defaultValue: type });
}

/** A type's words as a sentence on their own, a legend glyph's hover: "A list of texts" */
export function hoverTypeSentence(type: string): string {
  return sentence(hoverType(type));
}

/** Several types, "bytes or text" */
export function hoverTypes(types: readonly string[]): string {
  return listed([...new Set(types.map(hoverType))], 'or');
}

export interface PortWords {
  side: 'in' | 'out';
  /** What it takes (free) or gets or gives (wired), each a type */
  types: readonly string[];
  /** Its name, when it's one of several on its side, or a parameter's */
  label?: string;
  param?: boolean;
  /** An output whose type follows its input's ("bytes or text out, as what goes in") */
  follows?: boolean;
}

/** The hover's first sentence: what the port takes or gives */
export function portTypeSentence(w: PortWords): string {
  const types = hoverTypes(w.types);
  if (w.param) return `${tr('param', { label: w.label, types })}.`;
  // "An item of the list out" says it follows already
  const follows = w.follows && !w.types.includes('item');
  return portSentence(follows ? tr('follows', { types }) : portSide(w.side, types), w.label);
}

/** The hover's second sentence: wired or not, from or to what */
export function portStateSentence(
  w: Pick<PortWords, 'side' | 'param'>,
  wired: { from?: string; through?: string; to?: readonly string[]; empty?: boolean } | null
): string {
  if (w.param) {
    if (!wired?.from) return tr('paramFree');
    return tr(wired.empty ? 'paramWaits' : 'paramWired', { source: wired.from });
  }
  if (!wired) return portWires(null);
  if (w.side === 'out') return portWires({ to: wired.to ?? [] });
  return wired.through
    ? tr('wiredThrough', { source: wired.from, converter: wired.through })
    : portWires({ from: wired.from ?? '' });
}

/** A port's name on its node, for a side with several ports and for a parameter */
function portLabel(node: BmUiNode, port: BmPort): string | undefined {
  if (node.kind === 'tree') {
    if (port.direction === 'out') return i18n.t('tools.bitsmixer.nodes.treeBuilder.record');
    return i18n.t(
      port.id.endsWith(':name')
        ? 'tools.bitsmixer.nodes.treeBuilder.name'
        : 'tools.bitsmixer.nodes.treeBuilder.value'
    );
  }
  if (port.label) return port.label;
  if (node.kind === 'op') {
    return opText(node.op, port.param ? `params.${port.id}.label` : `ports.${port.id}.label`);
  }
  if (node.kind === 'monitor.check') {
    if (port.id === CHECK_PASSED || port.id === CHECK_FAILURES) return checkOutputName(port.id);
    return port.id;
  }
  if (node.kind === 'monitor.diff') return diffPortName(port.id);
  if (node.kind === 'monitor.tree' && port.id !== MONITOR_IN)
    return node.pins.find(p => p.id === port.id)?.name;
  return undefined;
}

/**
 * The name of the port a node waits on (`missingInput`) when it's a parameter or an input the node
 * can go without: nothing else says which one it is. Null for its other inputs
 */
export function waitedPortName(node: BmUiNode | undefined, portId: string | null): string | null {
  const port = node && portId !== null && portsOf(node).find(p => p.id === portId);
  if (!port || port.direction !== 'in') return null;
  const optional =
    node.kind === 'op' && specOf(node.op)?.inputs.some(p => p.id === portId && p.optional);
  return port.param || optional ? (portLabel(node, port) ?? null) : null;
}

/** The Diff's port's name, as on its node ("A", "Same") */
export function diffPortName(id: string): string | undefined {
  if (id === DIFF_A || id === DIFF_B)
    return i18n.t(`tools.bitsmixer.nodes.diff.inputs.${id}` as TranslationKey);
  if (id === DIFF_SAME || id === DIFF_CHANGES || id === DIFF_PATCH)
    return sentence(i18n.t(`tools.bitsmixer.nodes.diff.outputs.${id}` as TranslationKey));
  return undefined;
}

/** The Check's output's name, as on its node ("Passed") */
export function checkOutputName(id: string): string {
  return sentence(i18n.t(`tools.bitsmixer.nodes.check.outputs.${id}` as TranslationKey));
}

/** A port's name by its entry (node-entries.ts), as its node writes it */
function entryPortName({ nameKey, verbatim }: NodeEntryPort): string | undefined {
  if (!nameKey) return undefined;
  const name = i18n.t(nameKey);
  return verbatim ? name : sentence(name);
}

/** The picker's glyph of a port of a node that isn't an op */
export const entrySignature = (side: 'in' | 'out', port: NodeEntryPort): SignaturePort =>
  kindSignature(side, port.type, port.takes, entryPortName(port));

interface SpecPort {
  type: string;
  accepts?: readonly string[];
  items?: readonly string[];
}

/** What an input takes, as types for words: a list port its lists ("a list of texts or bytes") */
function takenTypes(p: SpecPort): string[] {
  if (p.type === 'list') return p.items ? p.items.map(listOf) : ['list'];
  return typesTaken(p);
}

/**
 * The types an output that follows an input (`typeOf`) can give, when that input takes several:
 * Replace by regex bytes or text, Split a list of bytes or of texts, Join its list's items, Item at
 * an item of any list. Null when it gives one type
 */
function followedTypes(o: { type: string }, src: SpecPort): string[] | null {
  // A list of any items (Item at, Filter): an item of it, or a list
  if (src.type === 'list' && !src.items) return [o.type === 'list' ? 'list' : 'item'];
  const from = (src.type === 'list' ? (src.items ?? []) : typesTaken(src)).filter(
    t => t !== 'list' && t !== 'any'
  );
  if (from.length < 2) return null;
  return o.type === 'list' ? from.map(listOf) : from;
}

/** What a free input takes, in a hover: a Tree view a record or a list */
function takenOnNode(node: BmUiNode, port: BmPort): string[] {
  if (node.kind === 'monitor.tree' && port.id === MONITOR_IN) return ['record', 'list'];
  return takenTypes(port);
}

/**
 * A node's port's hover (both sentences), from the sheet now: what it takes, gets or gives, and
 * what it's wired from or to. Undefined for a port the node doesn't have
 */
export function nodePortHover(
  sheet: Pick<BmSheet, 'nodes' | 'edges'>,
  nodeId: string,
  portId: string
): string | undefined {
  const node = sheet.nodes.find(n => n.id === nodeId);
  if (!node) return undefined;
  const ports = portsOf(node);
  const port = ports.find(p => p.id === portId);
  if (!port) return undefined;
  const side = port.direction;
  const several = ports.filter(p => p.direction === side && !p.param).length > 1;
  const label = port.param || port.label || several ? portLabel(node, port) : undefined;
  const words: PortWords = { side, types: [], label, param: port.param };
  if (side === 'in') {
    const edge = sheet.edges.find(e => e.to.node === nodeId && e.to.port === portId);
    if (!edge) {
      words.types = takenOnNode(node, port);
      // A Check letter kept for its rows after its wire was removed
      const kept = node.kind === 'monitor.check' && node.inputs.includes(port.id);
      return `${portTypeSentence(words)} ${kept ? tr('kept') : portStateSentence(words, null)}`;
    }
    const carried = outputTypeOf(sheet, edge.from);
    const conv = converterOf(sheet, edge);
    const runs = conv && !passesThrough(conv);
    words.types = [typeGiven(carried, conv)];
    const from = nodeTitle(sheet.nodes.find(n => n.id === edge.from.node));
    return `${portTypeSentence(words)} ${portStateSentence(words, {
      from,
      through: runs ? opTitle(conv.op) : undefined,
      empty: port.param && wireIsEmpty(sheet, { node: nodeId, port: portId }),
    })}`;
  }
  const out = sheet.edges.filter(e => e.from.node === nodeId && e.from.port === portId);
  words.types = [flowOf(sheet, nodeId).outputs[portId] ?? port.type];
  // An output that follows an input nothing's wired into yet: what it gives depends on it
  if (node.kind === 'op') {
    const spec = specOf(node.op);
    const o = spec?.outputs.find(p => p.id === portId);
    const src = o?.typeOf ? spec?.inputs.find(p => p.id === o.typeOf) : undefined;
    const wiredIn = src && sheet.edges.some(e => e.to.node === nodeId && e.to.port === src.id);
    const followed = o && src && !wiredIn ? followedTypes(o, src) : null;
    if (followed) {
      words.types = followed;
      words.follows = true;
    }
  }
  const to = out.map(e => nodeTitle(sheet.nodes.find(n => n.id === e.to.node)));
  return `${portTypeSentence(words)} ${portStateSentence(words, out.length ? { to } : null)}`;
}

// ---- the picker's signatures (bitsmixer-ports.md 5) ---------------------------------------------

/** One glyph of a picker entry's signature: its type as shown, whether a list, its hover */
export interface SignaturePort {
  side: 'in' | 'out';
  /** The type its glyph shows (the first one, for a port that takes several) */
  type: string;
  /** A list port that takes a list whole (Join's): its glyph is the list's, of `type`'s item */
  wholeList?: boolean;
  items?: readonly string[];
  hover: string;
}

/** The hover's type sentence of a picker glyph (no wired state: a picker entry has no wires) */
function signatureHover(w: PortWords): string {
  return portTypeSentence(w);
}

/** An op's signature in the picker: its inputs and its outputs (never its parameters) */
export function opSignature(spec: OpSpec): { inputs: SignaturePort[]; outputs: SignaturePort[] } {
  // A Template's inputs are its slots: a new one's, from the op's default template
  const ins = nodeSpec(spec, {}).inputs;
  const outs = spec.outputs.filter(p => !p.internal);
  const label = (id: string) => opText(spec.id, `ports.${id}.label`);
  // Unwired, the outputs' types are their first ones (Split: a list of texts, Item at: bytes)
  const t = typing(spec, {}, {});
  const given = t.ok ? t.outputs : {};
  return {
    inputs: ins.map(p => ({
      side: 'in',
      type: p.type === 'list' ? listPortType(p.items) : p.type,
      wholeList: p.type === 'list' || !!p.accepts?.includes('list'),
      items: p.items,
      hover: signatureHover({
        side: 'in',
        types: takenTypes(p),
        label:
          ins.length > 1
            ? ins === spec.inputs
              ? label(p.id)
              : slotWord(templateSlotOf(p.id) ?? p.id)
            : undefined,
      }),
    })),
    outputs: outs.map(o => {
      const type = given[o.id] ?? o.type;
      const src = o.typeOf ? ins.find(p => p.id === o.typeOf) : undefined;
      const followed = src ? followedTypes(o, src) : null;
      return {
        side: 'out',
        type,
        hover: signatureHover({
          side: 'out',
          types: followed ?? [type],
          follows: !!followed,
          label: outs.length > 1 ? label(o.id) : undefined,
        }),
      };
    }),
  };
}

/** A list port's type in words: of its one item type, else any list */
function listPortType(items?: readonly string[]): string {
  return items?.length === 1 ? listOf(items[0]) : 'list';
}

/** A picker entry's glyph that isn't an op's (the inputs, the views): its type, its hover */
export function kindSignature(
  side: 'in' | 'out',
  type: string,
  takes: readonly string[] = [type],
  label?: string
): SignaturePort {
  return { side, type, hover: signatureHover({ side, types: takes, label }) };
}
