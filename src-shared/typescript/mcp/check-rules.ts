/**
 * A Check's rule as an agent gives it: the one whole example the texts show, and for a rule that
 * isn't one, the field that is wrong and what it takes, from the format's own lists
 */
import { safeParse, type core } from 'zod/mini';
import { CheckRowSchema } from '../format/bitsmixer/schema';
import { issueText } from '../format/bitsmixer/chains';
import { say } from '../headless/texts';
import { knownTypeOf } from '../tools/bitsmixer/edit/collapse-env';
import {
  propsOf,
  propType,
  testsOf,
  type CheckOperand,
  type CheckRow,
} from '../tools/bitsmixer/projection/check';
import type { BmSheet } from '../tools/bitsmixer/projection/sheet';

/** The commonest rule: what is wired into a equals what is wired into b */
const EXAMPLE: Omit<CheckRow, 'id'> = {
  what: { input: 'a', prop: 'value' },
  test: 'eq',
  against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
};

export const ruleExample = (): string => JSON.stringify(EXAMPLE);

type Issues = NonNullable<ReturnType<typeof CheckRowSchema.safeParse>['error']>['issues'];
type Issue = Issues[number];

/** The values an issue's field may have, where it has a list of them */
const listOf = (issue: Issue): readonly unknown[] | null =>
  issue.code === 'invalid_value' ? issue.values : null;

/** The first wrong field, a union's by the form its `kind` names: its path and what it may be */
function wrongField(
  issue: Issue,
  rule: unknown,
  before: readonly PropertyKey[] = []
): { path: PropertyKey[]; list: readonly unknown[] | null; issue: Issue } {
  const path = [...before, ...issue.path];
  if (issue.code !== 'invalid_union') return { path, list: listOf(issue), issue };
  const kindOf = (branch: Issues) => branch.find(one => one.path.join('.') === 'kind');
  const given = issue.errors.find(branch => branch.length && !kindOf(branch));
  if (given) return wrongField(given[0], rule, path);
  const kinds = issue.errors.flatMap(branch => {
    const kind = kindOf(branch);
    return kind ? (listOf(kind) ?? []) : [];
  });
  return kinds.length
    ? { path: [...path, 'kind'], list: kinds, issue }
    : { path, list: null, issue };
}

/** The type of what is wired into a Check's input; undefined where nothing is, or it isn't known */
function typeAt(sheet: BmSheet, check: string, input: unknown): string | undefined {
  const edge = sheet.edges.find(e => e.to.node === check && e.to.port === input);
  const type = edge && knownTypeOf(sheet, edge.from);
  return type && propsOf(type).length && testsOf(type, { input: '', prop: 'items' }).length
    ? type
    : undefined;
}

/** A field's own list, or the part of it the type of the rule's input has */
function listFor(
  { path, list }: ReturnType<typeof wrongField>,
  rule: Record<string, unknown>,
  sheet: BmSheet,
  check: string
): readonly unknown[] | null {
  if (!list) return null;
  const at = path.join('.');
  const what = rule.what as CheckOperand | undefined;
  const type = typeAt(sheet, check, what?.input);
  if (at === 'what.prop' && type) return propsOf(type);
  if (at === 'test' && type && what) {
    const tests = testsOf(propType(type, what) ?? type, what);
    return tests.length ? tests : list;
  }
  if (at === 'against.operand.prop') {
    const { operand } = (rule.against ?? {}) as { operand?: CheckOperand };
    const other = typeAt(sheet, check, operand?.input);
    if (other) return propsOf(other);
  }
  return list;
}

/**
 * The first field, in a value its schema takes, that the schema doesn't have: the format keeps one a
 * later BinEye wrote, and one an agent gives would be kept and do nothing
 */
function strayIn(
  schema: core.$ZodType,
  value: unknown,
  edit: string
): { edit: string; field: string; fields: string } | null {
  const { def } = schema._zod as { def: core.$ZodTypes['_zod']['def'] };
  if (def.type === 'optional') return strayIn(def.innerType, value, edit);
  if (def.type === 'union') {
    const taken = def.options.find(one => safeParse(one, value).success);
    return taken ? strayIn(taken, value, edit) : null;
  }
  if (def.type !== 'object' || typeof value !== 'object' || value === null) return null;
  for (const [field, one] of Object.entries(value)) {
    const known = def.shape[field];
    if (!known) return { edit, field, fields: Object.keys(def.shape).join(', ') };
    const stray = strayIn(known, one, `${edit}.${field}`);
    if (stray) return stray;
  }
  return null;
}

/** Why a rule isn't one a Check has, in a sentence for the agent; null for a rule */
export function ruleProblem(
  rule: Record<string, unknown>,
  sheet: BmSheet,
  check: string
): string | null {
  const checked = CheckRowSchema.safeParse({ ...rule, id: 'r1' });
  if (checked.success) {
    const stray = strayIn(CheckRowSchema, rule, 'rule');
    return stray && say('mcp.edits.strayField', stray);
  }
  const wrong = wrongField(checked.error.issues[0], rule);
  const list = listFor(wrong, rule, sheet, check);
  const field = `rule.${wrong.path.map(String).join('.')}`;
  return say('mcp.edits.badRule', {
    issue: list
      ? say('mcp.edits.ruleField', { field, values: list.map(String).join(', ') })
      : `${issueText([{ path: [field], message: wrong.issue.message }])}.`,
    example: ruleExample(),
  });
}
