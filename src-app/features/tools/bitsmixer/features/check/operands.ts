/**
 * What a Check row's pickers offer, and the operands their choices give: *what* is an input or a
 * property of it, *is* the tests its type has, *against* another input's value of a type it compares
 * with.
 */
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import {
  comparable,
  propType,
  propsOf,
  sameOperand,
  takesInput,
  testsOf,
  type CheckItemType,
  type CheckOperand,
  type CheckProp,
  type CheckRow,
  type CheckTest,
} from '@shared/tools/bitsmixer/projection/check';
import type { Choice } from './choice-chip';
import type { Typing } from '@shared/tools/bitsmixer/check/check-words';
import type { Tr } from '@shared/tools/bitsmixer/tr';
import { typeWords } from '@shared/tools/bitsmixer/type-words';

const K = 'tools.bitsmixer.nodes.check';

/** The tests a row's *what* offers, and a test to fall back on when its current one isn't there */
export function testsFor(op: CheckOperand, typing: Typing): CheckTest[] {
  const inType = typing.type(op.input);
  if (inType === undefined) return [];
  const t = propType(inType, op);
  return t === null ? [] : testsOf(t, op);
}

/** A new row on the first input: its value, its first test */
export function newRow(inputs: readonly string[], typing: Typing): Omit<CheckRow, 'id'> {
  const input = inputs.find(l => typing.type(l) !== undefined) ?? inputs[0] ?? 'a';
  const type = typing.type(input);
  const prop: CheckProp = type === 'record' ? 'path' : type && isList(type) ? 'items' : 'value';
  const what: CheckOperand = {
    input,
    prop,
    ...(prop === 'path' ? { path: '', itemType: 'text' } : {}),
  };
  const tests = testsFor(what, typing);
  return { what, test: tests[0] ?? 'eq', against: { kind: 'typed', text: '' } };
}

/** The choices of *what*: every input's properties, grouped by letter */
export function operandChoices(
  t: Tr,
  letters: readonly string[],
  typing: Typing,
  only?: string
): Choice<string>[] {
  const out: Choice<string>[] = [];
  for (const l of letters) {
    const type = typing.type(l);
    if (type === undefined) continue;
    let first = true;
    for (const p of propsOf(type)) {
      const op: CheckOperand = { input: l, prop: p };
      const pt = propType(type, op);
      // Compared with (only): an operand of that type, or a path, whose first match is one
      const pathOf = p === 'path' && ['text', 'number', 'bool', 'bytes'].includes(only ?? '');
      if (only !== undefined && pt !== only && !pathOf && !(p === 'items' && itemOf(type) === only))
        continue;
      out.push({
        value: `${l}:${p}`,
        label:
          p === 'value' || p === 'items'
            ? p === 'items'
              ? `${l} ${t(`${K}.props.items`)}`
              : l
            : `${l} ${t(`${K}.props.${p}`, { n: 0 })}`,
        detail: pt ? typeWords(t, only !== undefined && p === 'path' ? only : pt) : undefined,
        hint: t(`${K}.propHints.${p}`),
        ...(first ? { group: `${l} · ${typeWords(t, type)}` } : {}),
      });
      first = false;
    }
  }
  return out;
}

/**
 * The inputs *against* offers: the operands of the subject's type (and, for = and ≠ on text or
 * bytes, of the other one, compared as UTF-8). Every input is offered, the row's own too (`a length
 * = a size`), but never the row's own operand: an item or a path of it is offered, its index or
 * path set after
 */
export function againstChoices(
  t: Tr,
  row: CheckRow,
  subject: string | undefined,
  letters: readonly string[],
  typing: Typing
): Choice<string>[] {
  if (!takesInput(row.test) || !subject) return [];
  // The row's own operand, by any of its names (a list's first is its item 0)
  const own = (choice: string) => {
    const op = operandOf(choice, NOTHING);
    return !SET_AFTER.includes(op.prop) && sameOperand(op, row.what);
  };
  const all = [
    ...operandChoices(t, letters, typing, subject),
    ...(['text', 'bytes'] as const)
      .filter(o => o !== subject && comparable(row.test, subject, o))
      .flatMap(o =>
        operandChoices(t, letters, typing, o).map(c => ({
          ...c,
          detail: `${c.detail ?? ''} · ${t(`${K}.typed.asUtf8`)}`,
        }))
      ),
  ].filter(
    // A path is offered for either type (its first match): once, as the subject's
    (c, i, list) =>
      !c.value.endsWith(':items') && !own(c.value) && list.findIndex(x => x.value === c.value) === i
  );
  // Each letter's heading on its first choice left, wherever the one carrying it was
  const heading = new Map<string, string>();
  for (const c of operandChoices(t, letters, typing)) {
    if (c.group) heading.set(c.value.split(':')[0], c.group);
  }
  return all.map((c, i) => {
    const l = c.value.split(':')[0];
    const first = i === 0 || all[i - 1].value.split(':')[0] !== l;
    const { group: _, ...rest } = c;
    void _;
    return first && heading.has(l) ? { ...rest, group: heading.get(l) } : rest;
  });
}

export function operandOf(choice: string, prev: CheckOperand): CheckOperand {
  const [input, prop] = choice.split(':') as [string, CheckProp];
  return {
    input,
    prop,
    ...(prop === 'item' ? { index: prev.index ?? 0 } : {}),
    ...(prop === 'path' || prop === 'matches'
      ? { path: prev.path ?? '', itemType: prev.itemType ?? 'text' }
      : {}),
  };
}

/** No operand to carry an index or a path from: a choice's item 0, its root path */
const NOTHING: CheckOperand = { input: '', prop: 'value' };
/** The properties whose index or path is set after they're picked */
const SET_AFTER: readonly CheckProp[] = ['item', 'path', 'matches'];

/**
 * The operand an *against* choice gives. Another input carries the previous operand's index or
 * path (the row's, compared at the same place of both), the row's own input never one that would
 * read the row's own value: its item 0 or root path, or item 1 when item 0 is the row's. A path
 * gives its first match, of the subject's type
 */
export function againstOperand(
  choice: string,
  row: CheckRow,
  subject: string | undefined,
  prev?: CheckOperand
): CheckOperand {
  const own = choice.split(':')[0] === row.what.input;
  let op = operandOf(choice, prev ?? (own ? NOTHING : row.what));
  if (own && sameOperand(op, row.what)) op = operandOf(choice, NOTHING);
  if (own && op.prop === 'item' && sameOperand(op, row.what)) op = { ...op, index: 1 };
  if (op.prop === 'path') op.itemType = (subject ?? 'text') as CheckItemType;
  return op;
}

/**
 * The operand *Another input* starts with: the first choice on another input, or else the first
 * on the row's own input that reads another value
 */
export function defaultAgainst(
  choices: readonly Choice<string>[],
  row: CheckRow,
  subject: string | undefined
): CheckOperand | null {
  const ops = choices.filter(c => !c.disabled).map(c => againstOperand(c.value, row, subject));
  return (
    ops.find(o => o.input !== row.what.input) ??
    ops.find(o => !sameOperand(o, row.what)) ??
    ops[0] ??
    null
  );
}
