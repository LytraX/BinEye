/**
 * The ops this build knows: their specs (op.json) and texts (texts.en.json), from the build's
 * virtual module (scripts/bitsmixer/vite-plugin-bitsmixer.mjs). One `op` node kind draws every op
 * from its spec (bitsmixer-nodes.md 2.2); nothing here is op-specific.
 */
import i18n from 'i18next';
import { bitsmixerTexts, opFolders, opSpecs } from 'virtual:bitsmixer-ops';
import { formatSize } from '../../utils/format-size';
import { sizeHint } from '../../utils/size-units';
import { bypassPair, isBypassPair, repeatPair, type OpSpec } from './op-spec';
import type { BmErrorInfo } from './client/types';
import type { TranslationKey } from '@shared/i18n/keys';
import { encodingName, unreadTextReason } from './links/unread-source';
import { unreadTextEncoding } from './projection/inline-data';

export type OpCategory = OpSpec['category'];

const SPECS = new Map(opSpecs.map(spec => [spec.id, spec]));

/** Every op's spec, sorted by id */
export function allOps(): readonly OpSpec[] {
  return opSpecs;
}

export function specOf(opId: string): OpSpec | undefined {
  return SPECS.get(opId);
}

/** The folder that defines an op, `<category>/<name>`: what its page is named by */
export function opFolderOf(opId: string): string | undefined {
  return opFolders[opId];
}

/** Whether some input or value makes the op give an error of its own */
export function mayFail(spec: OpSpec): boolean {
  if (spec.failsOnInput) return true;
  const texts = spec.id
    .split('.')
    .reduce<unknown>(
      (at, name) => (at as Record<string, unknown> | undefined)?.[name],
      bitsmixerTexts.ops
    ) as { errors?: object } | undefined;
  return Object.keys(texts?.errors ?? {}).length > 0;
}

/** The op acts outside the sheet (it sends or writes), so nothing runs it on its own */
export function isEffectOp(opId: string): boolean {
  return specOf(opId)?.purity === 'effect';
}

let registered = false;

/**
 * Adds every op's texts and the engine's error texts to the app's i18n under `tools.bitsmixer`
 * (beside the tool's own texts, `i18n/languages/en/tools/bitsmixer.ts`). Called once, when the
 * tool's module loads: Words never loads them.
 */
export function registerOpTexts(): void {
  if (registered) return;
  registered = true;
  i18n.addResourceBundle(
    'en',
    'translation',
    { tools: { bitsmixer: bitsmixerTexts } },
    true, // deep: keep the tool's own texts
    false
  );
}

/**
 * An op's text: its title, description, a port's or a parameter's label, tooltip or value. Empty
 * while i18next isn't set up, where its `t` gives undefined
 */
export function opText(opId: string, path: string, values?: Record<string, unknown>): string {
  return i18n.t(`tools.bitsmixer.ops.${opId}.${path}` as TranslationKey, values ?? {}) || '';
}

/** An op's name; its id for one this build doesn't have, a newer BinEye's */
export function opTitle(opId: string): string {
  return specOf(opId) ? opText(opId, 'title') : opId;
}

/** An enum value's text; a segment shows the part before its parenthesis, the rest is its hover */
export function valueTexts(
  opId: string,
  param: string,
  value: string
): { full: string; short: string } {
  const full = opText(opId, `params.${param}.values.${value}`);
  const cut = full.indexOf(' (');
  return { full, short: cut > 0 ? full.slice(0, cut) : full };
}

/** An output's name on its strip: its port's `short`, else its label */
export function outputName(opId: string, port: string): string {
  const short = `tools.bitsmixer.ops.${opId}.ports.${port}.short`;
  return opText(opId, `ports.${port}.${i18n.exists(short) ? 'short' : 'label'}`);
}

/**
 * The i18n key of an error: an op's (`<op id>.errors.<name>`), the engine's (`engine.errors.<name>`)
 * or a page node's (`nodes.<node>.errors.<name>`)
 */
export function errorKey(key: string): TranslationKey {
  return (
    /^(?:engine|nodes)\./.test(key) ? `tools.bitsmixer.${key}` : `tools.bitsmixer.ops.${key}`
  ) as TranslationKey;
}

/**
 * Why an op can't be bypassed, from its ports: "bytes in, record out"; null when it can
 */
export function bypassReason(spec: OpSpec, short?: boolean): string | null {
  const p = bypassPair(spec);
  if (isBypassPair(p)) return null;
  const type = (v: string) => i18n.t(`tools.bitsmixer.types.${v}` as TranslationKey);
  if (p.kind === 'types') {
    return i18n.t(short ? 'tools.bitsmixer.bypass.types' : 'tools.bitsmixer.bypass.typesHint', {
      from: type(p.from),
      to: type(p.to),
    });
  }
  if (p.kind === 'noInput')
    return i18n.t(short ? 'tools.bitsmixer.bypass.noInputShort' : 'tools.bitsmixer.bypass.noInput');
  return i18n.t(short ? 'tools.bitsmixer.bypass.portsShort' : 'tools.bitsmixer.bypass.ports');
}

/**
 * Why an op can't repeat: bypass's reason (it repeats on bypass's pair), or an op that
 * isn't pure; null when it can
 */
export function repeatReason(spec: OpSpec, short?: boolean): string | null {
  const p = repeatPair(spec);
  if (isBypassPair(p)) return null;
  if (p.kind === 'impure')
    return i18n.t(short ? 'tools.bitsmixer.repeat.impureShort' : 'tools.bitsmixer.repeat.impure');
  return bypassReason(spec, short);
}

let chainTitleOfDiagnostic: (id: string, definition?: string) => string | undefined = () =>
  undefined;

export function setChainTitleOfDiagnostic(resolve: typeof chainTitleOfDiagnostic): void {
  chainTitleOfDiagnostic = resolve;
}

let wireEndOfDiagnostic: (
  end: string,
  node?: string,
  definition?: string
) => string | undefined = () => undefined;

/**
 * How an error's words name an end of a wire, by the engine's `node.port`, the error's node and the
 * definition the wire is in, when it's an inner one
 */
export function setWireEndOfDiagnostic(resolve: typeof wireEndOfDiagnostic): void {
  wireEndOfDiagnostic = resolve;
}

/** The limits whose values count bytes, the engine's and an op's own */
const BYTE_LIMITS =
  /^(engine\.errors\.(limitMemory|limitSpill|limitSpillOff|limitOutput|limitInput|outOfMemory)|kdf\.scrypt\.derive\.errors\.memory|text\.template\.fill\.errors\.templateSize|record\.tree\.build\.errors\.treeTemplateSize)$/;

/** What a picture needs at once: an estimate, so rounded */
const MEMORY_NEEDS = /^image\..*\.errors\.memory$/;

/** An image's sizes run to nine digits: they read with their thousands, as its views say them */
const IMAGE_ERRORS = /^(?:image\.|engine\.errors\.image)/;

/**
 * An engine error in words, from its key and values (`BmError`'s, a status's). A value that names
 * a parameter or a port of the node's op (`{{name}}`: "key") reads as its label ("Key").
 */
export function errorText(
  error: BmErrorInfo,
  opId?: string,
  decorate: (text: string) => string = text => text,
  diagnosticDefinition = error.values.in
): string {
  const values: Record<string, string> = { ...error.values };
  // Only the engine's own name for a node could be said, which nobody sees anywhere
  if (
    error.key === 'engine.errors.graphUnknownNode' ||
    (error.key === 'engine.errors.graphUnknownPort' && values.node?.includes('~'))
  )
    return decorate(i18n.t('tools.bitsmixer.strip.unread'));
  const unread = error.key === 'engine.errors.opUnknown' ? unreadTextEncoding(values.op) : null;
  if (unread !== null)
    return decorate(
      i18n.t(`tools.bitsmixer.sources.unsupported.${unreadTextReason(unread)}`, {
        encoding: encodingName(unread),
      })
    );
  if (
    values.node &&
    ['chainRepeat', 'chainBypass', 'chainNoItem', 'chainNoPass', 'repeatNeverFails'].some(
      key => error.key === `engine.errors.${key}`
    )
  ) {
    values.node = chainTitleOfDiagnostic(values.node, diagnosticDefinition) ?? values.node;
  }
  if (error.key === 'engine.errors.graphTypeMismatch') {
    for (const end of ['from', 'to'] as const)
      values[end] =
        wireEndOfDiagnostic(values[end], error.node, diagnosticDefinition) ?? values[end];
    for (const type of ['fromType', 'toType'] as const)
      values[type] = i18n.t(`tools.bitsmixer.sheet.carries.${values[type]}`, {
        defaultValue: values[type],
      });
  }
  const spec = opId ? specOf(opId) : undefined;
  // A document bypasses an op that can't be: why, from the op's types, not its node id
  if (error.key === 'engine.errors.bypassNoPair' && spec) {
    return i18n.t('tools.bitsmixer.bypass.broken', { reason: bypassReason(spec, true) ?? '' });
  }
  // The same for repeat
  if (error.key === 'engine.errors.repeatNoPair' && spec) {
    return i18n.t('tools.bitsmixer.repeat.broken', { reason: repeatReason(spec, true) ?? '' });
  }
  // Until it fails, on an op that never fails: a document's
  if (error.key === 'engine.errors.repeatNeverFails' && spec) {
    return i18n.t('tools.bitsmixer.repeat.neverFailsBroken', { op: opTitle(spec.id) });
  }
  if (spec && typeof values.name === 'string') {
    const name = values.name;
    if (spec.params.some(p => p.id === name)) values.name = opText(spec.id, `params.${name}.label`);
    else if ([...spec.inputs, ...spec.outputs].some(p => p.id === name)) {
      values.name = opText(spec.id, `ports.${name}.label`);
    }
  }
  // Lists: an op named by its id reads as its title; two lists' ports as their labels
  if (typeof values.op === 'string') values.op = opTitle(values.op);
  if (spec) {
    for (const k of ['a', 'b'] as const) {
      const port = values[k];
      if (typeof port === 'string' && [...spec.inputs, ...spec.params].some(p => p.id === port)) {
        values[k] = spec.params.some(p => p.id === port)
          ? opText(spec.id, `params.${port}.label`)
          : opText(spec.id, `ports.${port}.label`);
      }
    }
  }
  if (BYTE_LIMITS.test(error.key)) {
    for (const k of ['needed', 'budget', 'spillLimit', 'size', 'max', 'limit']) {
      // Exact, never rounded: an input one byte over its limit doesn't read as the limit
      if (/^\d+$/.test(values[k] ?? '')) {
        const bytes = BigInt(values[k]);
        values[k] = sizeHint(bytes) ?? `${bytes.toLocaleString('en-US')} B`;
      }
    }
  }
  if (MEMORY_NEEDS.test(error.key) && values.needed)
    values.needed = formatSize(Number(values.needed));
  if (IMAGE_ERRORS.test(error.key)) {
    for (const [k, v] of Object.entries(values))
      if (/^-?\d+$/.test(v)) values[k] = BigInt(v).toLocaleString('en-US');
  }
  const key = errorKey(error.key);
  // A count picks the text's plural form (`<name>_one` beside `<name>`): i18next chooses by a
  // number, and the engine's values are strings. One past 2^53 stays as written (the general form)
  const options: Record<string, unknown> = { ...values };
  if (/^\d+$/.test(values.count ?? '') && Number.isSafeInteger(Number(values.count))) {
    options.count = Number(values.count);
  }
  const text = decorate(i18n.exists(key) ? i18n.t(key, options) : error.key);
  // A chain's pass that failed: "Pass 4: ..."
  if (
    error.key !== 'engine.errors.chainNoPass' &&
    values.pass !== undefined &&
    values.items === undefined
  ) {
    return i18n.t('tools.bitsmixer.repeat.passError', {
      pass: Number(values.pass).toLocaleString('en-US'),
      text,
    });
  }
  // An item's error in a run per item, or a match's in Values: "Item 7 of 12: ..."
  if (
    error.key !== 'engine.errors.chainNoItem' &&
    values.item !== undefined &&
    values.items !== undefined
  ) {
    return i18n.t('tools.bitsmixer.list.itemError', {
      item: Number(values.item).toLocaleString('en-US'),
      items: Number(values.items).toLocaleString('en-US'),
      text,
    });
  }
  return text;
}

/** What kind of error a key is, for the status icon (bitsmixer-nodes.md 4.4) */
export type ErrorKind =
  | 'input'
  | 'limit'
  | 'noInput'
  | 'cancelled'
  /** A value made with a secret, which only a view that was asked to shows */
  | 'covered'
  /** What it needs is a secret that has no value */
  | 'noSecret';

export function errorKind(key: string): ErrorKind {
  if (key === 'engine.errors.inputMissing') return 'noInput';
  if (key === 'engine.errors.cancelled') return 'cancelled';
  if (key === 'engine.errors.covered') return 'covered';
  if (key === 'engine.errors.secretMissing') return 'noSecret';
  if (/^engine\.errors\.(limit|outOfMemory)/.test(key)) return 'limit';
  return 'input';
}

/**
 * A parser: an op that reads bytes or text into a tree (a `record` out of an input that isn't
 * one). Its record starts with the bytes it read, so the record's offsets are its input's; a
 * record over bytes of its own (`ownBytes`) doesn't count
 */
export function isParserSpec(spec: OpSpec): boolean {
  return (
    spec.outputs.some(p => p.type === 'record' && !p.ownBytes) &&
    spec.inputs.length > 0 &&
    // An input that takes a record, by its type or as one it accepts (the Tree node's slots), means
    // the record isn't over the bytes it read: the Tree node's is over its own text
    spec.inputs.every(p => p.type !== 'record' && !(p.accepts ?? []).includes('record'))
  );
}

/**
 * The parsers' op ids, from the specs: highlighting between a Tree view and its
 * parser's input (`stores/highlight.ts`) can't leave a new parser out, as it left Parse XML out
 */
export function parserOpIds(): ReadonlySet<string> {
  return new Set(
    allOps()
      .filter(isParserSpec)
      .map(spec => spec.id)
  );
}

/**
 * The parsers named in Tree view's hover, so the list grows as parsers come
 */
export function parserTitles(): string[] {
  return allOps()
    .filter(spec => !spec.internal && isParserSpec(spec))
    .map(spec => opTitle(spec.id));
}
