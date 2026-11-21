/**
 * The queries a Tree monitor's row offers (task 121 part 3; UI.md, "Queries from the tree"), for
 * people who don't write JSONPath. Each is a raw expression the Query node's field then shows and
 * the user can edit:
 *
 * - **This value:** the row's own path, `$.users[3].name`.
 * - **All like this:** an array index on the path made `[*]`: one entry per index, innermost
 *   first (its words name the array), and one with all of them when there are several.
 * - **Where …:** for a row inside an object that is an array's item, with a value of its own (a
 *   string, a number, true, false, null): the array filtered by that member's value,
 *   `$.users[?@.role == 'admin']`; and the same with the row's own path below it,
 *   `$.users[?@.role == 'admin'].role`.
 * - **Everything named `key`:** `$..key`, for a member's row.
 */
import {
  friendlyPath,
  normalizedName,
  unescapeJson,
  type ItemKind,
  type PathStep,
} from '@shared/bitsmixer/record/record';

export type RowQueryKind = 'value' | 'like' | 'likeAll' | 'where' | 'whereBelow' | 'named';

export interface RowQuery {
  kind: RowQueryKind;
  expression: string;
  /** Its words' values: the index made `[*]`, the member and the value, the name */
  values: Record<string, string>;
}

/** RFC 9535 2.5.1.1: a name a dot can write (`.name`) */
const SHORTHAND = /^[A-Za-z_\u0080-퟿-\u{10FFFF}][A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*$/u;

/** A path with some of its indexes as `[*]` */
function withWildcards(steps: readonly PathStep[], at: ReadonlySet<number>): string {
  return (
    '$' +
    steps
      .map((s, i) =>
        'index' in s
          ? at.has(i)
            ? '[*]'
            : `[${s.index}]`
          : SHORTHAND.test(s.name)
            ? `.${s.name}`
            : normalizedName(s.name)
      )
      .join('')
  );
}

/** A string as a JSONPath string literal in single quotes (RFC 9535 2.3.1.1), its escapes */
export function stringLiteral(text: string): string {
  let out = "'";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "'") out += "\\'";
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
    else if (c >= 0xd800 && c <= 0xdfff) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + "'";
}

/**
 * A scalar's value as a filter's literal, from its JSON text: a string unescaped and written in
 * single quotes; a number, true, false or null as written (JSON's are JSONPath's too). Null for a
 * container.
 */
export function literalOf(kind: ItemKind, raw: Uint8Array): string | null {
  switch (kind) {
    case 'string':
      return stringLiteral(unescapeJson(raw, true));
    case 'number':
    case 'true':
    case 'false':
    case 'null':
      return new TextDecoder().decode(raw);
    default:
      return null;
  }
}

/**
 * The row's queries. `literal`: the row's value as a filter's literal (`literalOf`), or null when
 * it has none (a container, or its bytes aren't read yet)
 */
export function rowQueries(steps: readonly PathStep[], literal: string | null): RowQuery[] {
  const out: RowQuery[] = [{ kind: 'value', expression: friendlyPath(steps), values: {} }];
  // All like this: innermost index first, then all of them
  const indexes = steps.flatMap((s, i) => ('index' in s ? [i] : []));
  for (const i of [...indexes].reverse()) {
    const before = friendlyPath(steps.slice(0, i));
    out.push({
      kind: 'like',
      expression: withWildcards(steps, new Set([i])),
      values: { array: before },
    });
  }
  if (indexes.length > 1) {
    out.push({ kind: 'likeAll', expression: withWildcards(steps, new Set(indexes)), values: {} });
  }
  // Where …: the innermost array whose item is an object holding the row
  if (literal !== null) {
    for (let a = steps.length - 2; a >= 0; a--) {
      const item = steps[a];
      const member = steps[a + 1];
      if (!('index' in item) || !('name' in member)) continue;
      const rel = friendlyPath(steps.slice(a + 1)).slice(1); // `.role`, `['a b']`, `.p.city`
      const head = friendlyPath(steps.slice(0, a));
      const filter = `[?@${rel} == ${literal}]`;
      const shown = rel.startsWith('.') ? rel.slice(1) : rel;
      out.push({
        kind: 'where',
        expression: head + filter,
        values: { member: shown, value: literal },
      });
      out.push({
        kind: 'whereBelow',
        expression: head + filter + rel,
        values: { member: shown, value: literal },
      });
      break;
    }
  }
  // Everything named this
  const last = steps[steps.length - 1];
  if (last && 'name' in last) {
    out.push({
      kind: 'named',
      expression: '$..' + (SHORTHAND.test(last.name) ? last.name : normalizedName(last.name)),
      values: { name: last.name },
    });
  }
  return out;
}
