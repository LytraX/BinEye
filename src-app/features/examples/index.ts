import { readDocExample } from '@features/help/documentation';
import { examples } from './examples-library';

export { EXAMPLE_KINDS, toolOfKind, type Example, type ExampleKind } from './examples';
export { examples };

/** An example of the documentation by its page's name for it, beside the library's ids */
const DOC_EXAMPLE = 'doc:';

export const docExampleId = (name: string) => DOC_EXAMPLE + name;

/** An example's document by its id, the library's or the documentation's; null when this build has none by it */
export async function readExampleDocument(id: string): Promise<unknown> {
  if (id.startsWith(DOC_EXAMPLE)) return readDocExample(id.slice(DOC_EXAMPLE.length));
  return (await examples.find(example => example.id === id)?.load()) ?? null;
}
