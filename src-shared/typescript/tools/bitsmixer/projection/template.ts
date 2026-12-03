/**
 * The Template node (`text.template.fill`, ENGINE.md "Template"): an op node whose inputs are its
 * template's slots. The op's one variadic input (`slot1` to `slot256`) is, on the page, one port per
 * distinct slot name in the order of first appearance, identified by the name: a wire's `to.port`
 * is `slot:<name>` (a prefix no op's own port has, so a slot may have any name, `out` and `in`
 * included), editing the template elsewhere keeps every wire, and the engine's port is found from
 * the name's place when the graph is made (`templateEnginePort`).
 *
 * The template is read in the node's syntax (`syntax`, text-slots.ts). The slots' rules (escaping,
 * bytes, missing) are the op's internal `slots` parameter, canonical JSON in the template's order,
 * written with the template in one edit (`templateEdit`).
 */
import type { OpSpec } from '../op-spec';
import {
  readTextSlots,
  renameTextSlot,
  slotSyntaxOf,
  slotWord,
  textSlots,
  type SlotSyntax,
  type TextSlotError,
} from './text-slots';

export const TEMPLATE_OP = 'text.template.fill';
export const TEMPLATE_DEFAULT = 'Hello, ${name}!';
export const TEMPLATE_SLOTS_MAX = 256;
/** The template's text in UTF-8 bytes, as the engine checks it */
export const TEMPLATE_TEXT_MAX = 1 << 20;
/** What starts a slot's port id: no op's own port id has a colon */
export const TEMPLATE_PORT_PREFIX = 'slot:';

export const TEMPLATE_ESCAPES = ['none', 'json', 'xmlText', 'xmlAttribute', 'url'] as const;
/** The bytes rules one can choose; `detect` is a rule not yet found (the first value decides) */
export const TEMPLATE_BYTES = ['base64', 'hex', 'text'] as const;
export const TEMPLATE_MISSING = ['fail', 'empty'] as const;

export type TemplateEscape = (typeof TEMPLATE_ESCAPES)[number];
export type TemplateBytes = (typeof TEMPLATE_BYTES)[number] | 'detect';
export type TemplateMissing = (typeof TEMPLATE_MISSING)[number];

export interface TemplateRule {
  name: string;
  escape?: TemplateEscape;
  bytes?: TemplateBytes;
  missing?: TemplateMissing;
}

/** A template the node can't take, in the op's own error words (texts.en.json `errors`) */
export interface TemplateProblem {
  error: 'templateSize' | 'templateSlotsMax' | TextSlotError;
  values: Record<string, string>;
  /** Where it is in the text (UTF-16 units), for a slot's problem */
  start?: number;
  end?: number;
}

type Params = Readonly<Record<string, unknown>>;

/** The node's template: its parameter, or the op's default on a node from before it had one */
export function templateTextOf(params: Params): string {
  return typeof params.template === 'string' ? params.template : TEMPLATE_DEFAULT;
}

/** The node's syntax: its parameter, or the default */
export function templateSyntaxOf(params: Params): SlotSyntax {
  return slotSyntaxOf(params.syntax);
}

/** A slot's port id on the page */
export function templatePortId(name: string): string {
  return TEMPLATE_PORT_PREFIX + name;
}

/** The slot a page port id is, or null when it isn't a slot's */
export function templateSlotOf(port: string): string | null {
  return port.startsWith(TEMPLATE_PORT_PREFIX) ? port.slice(TEMPLATE_PORT_PREFIX.length) : null;
}

/** A slot's name as the node's syntax writes it */
export function templateSlotWord(params: Params, name: string): string {
  return slotWord(name, templateSyntaxOf(params));
}

const utf8 = new TextEncoder();

/** What's wrong with a template as it's typed, before the engine sees it; null when nothing */
export function templateProblem(
  text: string,
  syntax: SlotSyntax = 'dollar'
): TemplateProblem | null {
  // A UTF-16 unit is at most 3 UTF-8 bytes: only a text that could be past the limit is encoded
  if (text.length * 3 > TEMPLATE_TEXT_MAX && utf8.encode(text).length > TEMPLATE_TEXT_MAX)
    return { error: 'templateSize', values: { limit: '1 MiB' } };
  const parsed = textSlots(text, syntax);
  if ('error' in parsed)
    return { error: parsed.error, values: parsed.values, start: parsed.start, end: parsed.end };
  if (parsed.names.length > TEMPLATE_SLOTS_MAX)
    return { error: 'templateSlotsMax', values: { limit: String(TEMPLATE_SLOTS_MAX) } };
  return null;
}

/** The template's slot names, each once, in the order of first appearance; none when it's refused */
export function templateNames(text: string, syntax: SlotSyntax = 'dollar'): string[] {
  const parsed = textSlots(text, syntax);
  return 'names' in parsed && parsed.names.length <= TEMPLATE_SLOTS_MAX ? parsed.names : [];
}

/** The node's slot names in its syntax */
export function templateNamesOf(params: Params): string[] {
  return templateNames(templateTextOf(params), templateSyntaxOf(params));
}

/** The template read for its editor: its pieces, or where it's refused */
export const templateReading = readTextSlots;

const has = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/** A stored escaping: the one XML rule there was reads as XML attribute, which escapes more */
function escapeOf(v: unknown): TemplateEscape | undefined {
  if (v === 'xml') return 'xmlAttribute';
  return has(TEMPLATE_ESCAPES, v) ? v : undefined;
}

/** The stored rules, by name (a rules text that isn't JSON reads as none: each at its defaults) */
function storedRules(params: Params): Map<string, TemplateRule> {
  const rules = new Map<string, TemplateRule>();
  if (typeof params.slots !== 'string') return rules;
  let parsed: unknown;
  try {
    parsed = JSON.parse(params.slots);
  } catch {
    return rules;
  }
  if (!Array.isArray(parsed)) return rules;
  for (const r of parsed as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object' || typeof r.name !== 'string') continue;
    const escape = escapeOf(r.escape);
    rules.set(r.name, {
      name: r.name,
      ...(escape ? { escape } : {}),
      ...(has([...TEMPLATE_BYTES, 'detect'] as const, r.bytes) ? { bytes: r.bytes } : {}),
      ...(has(TEMPLATE_MISSING, r.missing) ? { missing: r.missing } : {}),
    });
  }
  return rules;
}

/** Each slot's rules, in the template's order */
export function templateRules(params: Params): TemplateRule[] {
  const stored = storedRules(params);
  return templateNamesOf(params).map(name => stored.get(name) ?? { name });
}

/**
 * The rules as the op's parameter: canonical JSON (each object's members by name, a rule at its
 * default left out), as the engine keys it
 */
export function slotsParam(rules: readonly TemplateRule[]): string {
  return JSON.stringify(
    rules.map(r => ({
      ...(r.bytes && r.bytes !== 'base64' ? { bytes: r.bytes } : {}),
      ...(r.escape && r.escape !== 'none' ? { escape: r.escape } : {}),
      ...(r.missing && r.missing !== 'fail' ? { missing: r.missing } : {}),
      name: r.name,
    }))
  );
}

/** A slot's rules with one changed, as the node's two parameters' new `slots` */
export function withSlotRule(
  params: Params,
  name: string,
  patch: Partial<Omit<TemplateRule, 'name'>>
): string | null {
  const rules = templateRules(params);
  const k = rules.findIndex(r => r.name === name);
  if (k < 0) return null;
  const next = rules.map((r, i) => (i === k ? { ...r, ...patch } : r));
  const text = slotsParam(next);
  return text === params.slots ? null : text;
}

export interface TemplateEdit {
  template: string;
  syntax: SlotSyntax;
  slots: string;
  /** Each kept slot's name before the edit, by its name after it (a renamed slot's old name) */
  kept: ReadonlyMap<string, string>;
  /** The slots the edit takes away, by their names before it */
  removed: readonly string[];
}

/**
 * A new template's slots from the node's: a name still there keeps its rules and its wire; one
 * slot renamed in place (the same slots but one, at its place, the old name gone and the new one
 * not there before) keeps them under its new name, as does every slot `renamed` names (old name
 * to new); a new name starts at the defaults. Null when the text is refused (`templateProblem`),
 * unless the syntax changes: a text the new syntax refuses has no slots
 */
export function templateEdit(
  params: Params,
  text: string,
  syntax: SlotSyntax = templateSyntaxOf(params),
  renamed?: ReadonlyMap<string, string>
): TemplateEdit | null {
  const syntaxChanged = syntax !== templateSyntaxOf(params);
  if (templateProblem(text, syntax) && !syntaxChanged) return null;
  const before = templateNamesOf(params);
  const after = templateNames(text, syntax);
  const stored = storedRules(params);
  const kept = new Map<string, string>();
  for (const name of after) if (before.includes(name)) kept.set(name, name);
  if (renamed) {
    for (const [from, to] of renamed)
      if (before.includes(from) && after.includes(to) && !before.includes(to)) kept.set(to, from);
  } else if (!syntaxChanged && before.length === after.length) {
    // A syntax change keeps only the names still there: its slots aren't typed in place
    const changed = after.flatMap((name, k) => (name !== before[k] ? [k] : []));
    if (
      changed.length === 1 &&
      !after.includes(before[changed[0]]) &&
      !before.includes(after[changed[0]])
    ) {
      kept.set(after[changed[0]], before[changed[0]]);
    }
  }
  const rules = after.map(name => {
    const from = kept.get(name);
    const rule = from !== undefined ? stored.get(from) : undefined;
    return rule ? { ...rule, name } : { name };
  });
  const keptBefore = new Set(kept.values());
  return {
    template: text,
    syntax,
    slots: slotsParam(rules),
    kept,
    removed: before.filter(name => !keptBefore.has(name)),
  };
}

/** Why a slot can't be renamed to a name, or null when it can */
export type SlotRenameProblem = 'renameName' | 'renameTaken';
export function slotRenameProblem(params: Params, name: string): SlotRenameProblem | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return 'renameName';
  if (templateNamesOf(params).includes(name)) return 'renameTaken';
  return null;
}

/**
 * Every occurrence of a slot renamed in the template, its rules and wire kept: the edit, or null
 * when the name can't be taken or the template is refused
 */
export function templateRename(params: Params, from: string, to: string): TemplateEdit | null {
  if (slotRenameProblem(params, to)) return null;
  const syntax = templateSyntaxOf(params);
  const text = renameTextSlot(templateTextOf(params), syntax, from, to);
  if (text === null) return null;
  return templateEdit(params, text, syntax, new Map([[from, to]]));
}

/** The engine's port for a slot's page port (`slot1` for the first name), or null */
export function templateEnginePort(params: Params, port: string): string | null {
  const name = templateSlotOf(port);
  if (name === null) return null;
  const k = templateNamesOf(params).indexOf(name);
  return k < 0 ? null : `slot${k + 1}`;
}

/** The page port an engine port is (`slot2`: the second name's), or null */
export function templatePortOfEngine(params: Params, port: string): string | null {
  const m = /^slot([1-9][0-9]*)$/.exec(port);
  if (!m) return null;
  const name = templateNamesOf(params)[Number(m[1]) - 1];
  return name === undefined ? null : templatePortId(name);
}

const specs = new WeakMap<OpSpec, Map<string, OpSpec>>();

/**
 * The op's spec as one node sees it: Template's variadic input as a port per slot (`slot:<name>`);
 * any other op's spec as it is. The same object for the same template and syntax, so what's
 * memoised on a spec stays
 */
export function nodeSpec(spec: OpSpec, params: Params): OpSpec {
  if (spec.id !== TEMPLATE_OP) return spec;
  const text = templateTextOf(params);
  const syntax = templateSyntaxOf(params);
  const key = syntax + '\u0000' + text;
  let byText = specs.get(spec);
  if (!byText) {
    byText = new Map();
    specs.set(spec, byText);
  }
  const known = byText.get(key);
  if (known) return known;
  // The variadic input (expanded or not): its first port is every slot's
  const { variadic: _variadic, ...slot } = spec.inputs[0];
  const inputs = templateNames(text, syntax).map(name => ({
    ...slot,
    id: templatePortId(name),
    optional: true,
  }));
  const shaped: OpSpec = { ...spec, inputs };
  if (byText.size >= 64) byText.clear();
  byText.set(key, shaped);
  return shaped;
}

/** Whether an op node is a Template, whose input ports are its slots */
export function isTemplateOp(op: string): boolean {
  return op === TEMPLATE_OP;
}

/**
 * A Template wire saved before slot ports had their prefix (`to.port` the bare name): its port now.
 * Any other port as it is
 */
export function templatePortRead(port: string): string {
  return port.startsWith(TEMPLATE_PORT_PREFIX) ? port : templatePortId(port);
}
