/**
 * Picking Custom starts from the alphabet you had (task 118 fix 1): when an op's choice turns to
 * the value that shows a custom alphabet (a text parameter with an `alphabet` rule, visible when
 * the choice equals that value), and the custom alphabet was never set (missing, empty, or still
 * the spec's default), it takes the letters of the alphabet that was chosen. The node stays valid,
 * its output doesn't change, and the user edits from a real alphabet. A custom alphabet the user
 * set is kept.
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { namedAlphabet } from '@shared/tools/bitsmixer/alphabet';
import { visibleValues, type OpSpec } from '@shared/tools/bitsmixer/op-spec';

export function withParam(
  spec: OpSpec | undefined,
  params: Readonly<Record<string, BmParam>>,
  param: string,
  value: BmParam
): Record<string, BmParam> {
  const next: Record<string, BmParam> = { ...params, [param]: value };
  if (!spec) return next;
  const before = params[param] ?? spec.params.find(p => p.id === param)?.default;
  if (typeof before !== 'string' || before === value) return next;
  for (const p of spec.params) {
    const when = p.visibleWhen;
    if (
      !p.alphabet ||
      !when ||
      when.param !== param ||
      !visibleValues(when).some(v => v === value)
    ) {
      continue;
    }
    const current = params[p.id];
    if (typeof current === 'string' && current !== '' && current !== p.default) continue;
    const letters = namedAlphabet(p.alphabet.size, before);
    if (letters) next[p.id] = letters;
  }
  return next;
}
