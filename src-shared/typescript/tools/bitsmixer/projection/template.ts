/**
 * The Template node (`text.template.fill`, ENGINE.md "Template"): an op node whose inputs are its
 * template's slots. The op's one variadic input (`slot1` to `slot256`) is, on the page, one port per
 * distinct slot name in the order of first appearance, identified by the name: a wire's `to.port`
 * is the slot's name, so editing the template elsewhere keeps every wire, and the engine's port is
 * found from the name's place when the graph is made (`templateEnginePort`).
 *
 * The slots' rules (escaping, bytes, missing) are the op's internal `slots` parameter, canonical
 * JSON in the template's order, written with the template in one edit (`templateEdit`).
 */
import type { OpSpec } from '../op-spec';
import { textSlots } from './text-slots';

export const TEMPLATE_OP = 'text.template.fill';
export const TEMPLATE_DEFAULT = 'Hello, ${name}!';
export const TEMPLATE_SLOTS_MAX = 256;
/** The template's text in UTF-8 bytes, as the engine checks it */
export const TEMPLATE_TEXT_MAX = 1 << 20;

export const TEMPLATE_ESCAPES = ['none', 'json', 'xml', 'url'] as const;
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
  error: 'templateSize' | 'slotUnclosed' | 'slotName' | 'templateSlotsMax';
  values: Record<string, string>;
}

type Params = Readonly<Record<string, unknown>>;

/** The node's template: its parameter, or the op's default on a node from before it had one */
export function templateTextOf(params: Params): string {
  return typeof params.template === 'string' ? params.template : TEMPLATE_DEFAULT;
}

const utf8 = new TextEncoder();

/** What's wrong with a template as it's typed, before the engine sees it; null when nothing */
export function templateProblem(text: string): TemplateProblem | null {
  // A UTF-16 unit is at most 3 UTF-8 bytes: only a text that could be past the limit is encoded
  if (text.length * 3 > TEMPLATE_TEXT_MAX && utf8.encode(text).length > TEMPLATE_TEXT_MAX)
    return { error: 'templateSize', values: { limit: '1 MiB' } };
  const parsed = textSlots(text);
  if ('error' in parsed)
    return { error: parsed.error, values: { position: String(parsed.position) } };
  if (parsed.names.length > TEMPLATE_SLOTS_MAX)
    return { error: 'templateSlotsMax', values: { limit: String(TEMPLATE_SLOTS_MAX) } };
  return null;
}

/** The template's slot names, each once, in the order of first appearance; none when it's refused */
export function templateNames(text: string): string[] {
  const parsed = textSlots(text);
  return 'names' in parsed && parsed.names.length <= TEMPLATE_SLOTS_MAX ? parsed.names : [];
}

const has = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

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
    rules.set(r.name, {
      name: r.name,
      ...(has(TEMPLATE_ESCAPES, r.escape) ? { escape: r.escape } : {}),
      ...(has([...TEMPLATE_BYTES, 'detect'] as const, r.bytes) ? { bytes: r.bytes } : {}),
      ...(has(TEMPLATE_MISSING, r.missing) ? { missing: r.missing } : {}),
    });
  }
  return rules;
}

/** Each slot's rules, in the template's order */
export function templateRules(params: Params): TemplateRule[] {
  const stored = storedRules(params);
  return templateNames(templateTextOf(params)).map(name => stored.get(name) ?? { name });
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
  slots: string;
  /** Each kept slot's port before the edit, by its name after it (a renamed slot's old name) */
  kept: ReadonlyMap<string, string>;
  /** The slots the edit takes away, by their names before it */
  removed: readonly string[];
}

/**
 * A new template's slots from the node's: a name still there keeps its rules and its wire; one
 * slot renamed in place (the same slots but one, at its place, the old name gone and the new one
 * not there before) keeps them under its new name; a new name starts at the defaults. Null when
 * the text is refused (`templateProblem`)
 */
export function templateEdit(params: Params, text: string): TemplateEdit | null {
  if (templateProblem(text)) return null;
  const before = templateNames(templateTextOf(params));
  const after = templateNames(text);
  const stored = storedRules(params);
  const kept = new Map<string, string>();
  for (const name of after) if (before.includes(name)) kept.set(name, name);
  if (before.length === after.length) {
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
    slots: slotsParam(rules),
    kept,
    removed: before.filter(name => !keptBefore.has(name)),
  };
}

/** The engine's port for a slot (`slot1` for the first name), or null when it isn't one */
export function templateEnginePort(params: Params, name: string): string | null {
  const k = templateNames(templateTextOf(params)).indexOf(name);
  return k < 0 ? null : `slot${k + 1}`;
}

/** The slot an engine port is (`slot2`: the second name), or null */
export function templateSlotOfPort(params: Params, port: string): string | null {
  const m = /^slot([1-9][0-9]*)$/.exec(port);
  if (!m) return null;
  return templateNames(templateTextOf(params))[Number(m[1]) - 1] ?? null;
}

const specs = new WeakMap<OpSpec, Map<string, OpSpec>>();

/**
 * The op's spec as one node sees it: Template's variadic input as a port per slot name (each
 * labelled by the name on the node); any other op's spec as it is. The same object for the same
 * template, so what's memoised on a spec stays
 */
export function nodeSpec(spec: OpSpec, params: Params): OpSpec {
  if (spec.id !== TEMPLATE_OP) return spec;
  const text = templateTextOf(params);
  let byText = specs.get(spec);
  if (!byText) {
    byText = new Map();
    specs.set(spec, byText);
  }
  const known = byText.get(text);
  if (known) return known;
  // The variadic input (expanded or not): its first port is every slot's
  const { variadic: _variadic, ...slot } = spec.inputs[0];
  const inputs = templateNames(text).map(name => ({ ...slot, id: name, optional: true }));
  const shaped: OpSpec = { ...spec, inputs };
  if (byText.size >= 64) byText.clear();
  byText.set(text, shaped);
  return shaped;
}

/** Whether an op node is a Template, whose input ports are its slots' names */
export function isTemplateOp(op: string): boolean {
  return op === TEMPLATE_OP;
}
