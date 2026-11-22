/**
 * The queries an XML row offers (task 125; UI.md, "Queries from the tree"): the JSON ones' (task
 * 121) in XPath, for people who don't write it. Each is a raw expression the Query field shows:
 *
 * - **This value:** the row's own path, `/catalog/book[2]/title`.
 * - **All like this:** its path with every place dropped, `/catalog/book/title`.
 * - **Where …:** for a row with a value of its own under a repeated element (a step with a place):
 *   that element filtered by the row's value, `/catalog/book[title='Dune']`, and the same with
 *   the row's own path below it, `/catalog/book[title='Dune']/title`.
 * - **Everything named …:** `//title`, `//@id`.
 */
import type { XmlPath } from '@/bitsmixer/features/tree/xml-path';
import { xpathLiteral } from '@/bitsmixer/features/tree/xml-path';
import type { RowQuery } from './row-queries';

/** A value this long or longer isn't made a filter */
const MAX_VALUE = 200;

export function xmlRowQueries(path: XmlPath, value: string | null): RowQuery[] {
  const steps = path.steps;
  const out: RowQuery[] = [{ kind: 'value', expression: path.xpath, values: {} }];
  if (steps.length === 0) return out;
  const plain = '/' + steps.map(s => s.test).join('/');
  if (plain !== path.xpath) out.push({ kind: 'likeAll', expression: plain, values: {} });
  const last = steps[steps.length - 1];
  const leaf =
    value !== null &&
    value.length < MAX_VALUE &&
    (last.item.kind === 'attribute' ||
      (last.item.kind === 'element' && last.item.count - last.item.attrs <= 1));
  if (leaf) {
    // The innermost repeated element above the row
    let at = -1;
    for (let i = steps.length - 2; i >= 0; i--) {
      if (steps[i].index !== null && steps[i].item.kind === 'element') {
        at = i;
        break;
      }
    }
    if (at >= 0) {
      const rel = steps
        .slice(at + 1)
        .map(s => s.test)
        .join('/');
      const filter = `${rel}=${xpathLiteral(value)}`;
      const head =
        '/' +
        steps
          .slice(0, at)
          .map(s => s.text)
          .concat(`${steps[at].test}[${filter}]`)
          .join('/');
      const values = { member: rel, value: xpathLiteral(value) };
      out.push({ kind: 'where', expression: head, values });
      out.push({ kind: 'whereBelow', expression: `${head}/${rel}`, values });
    }
  }
  const name =
    last.item.kind === 'attribute' ? last.test : last.item.kind === 'element' ? last.test : null;
  if (name && !name.startsWith('*')) {
    out.push({ kind: 'named', expression: `//${name}`, values: { name: name.replace(/^@/, '@') } });
  }
  return out;
}
