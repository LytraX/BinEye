import { readDocExample } from '@features/help/documentation';
import { examples } from './examples-library';

export { EXAMPLE_KINDS, toolOfKind, type Example, type ExampleKind } from './examples';
export { examples };

/** An op's example by its page's name for it, beside the library's ids */
const OP_EXAMPLE = 'op:';

export const opExampleId = (name: string) => OP_EXAMPLE + name;

/** An example's document by its id, the library's or an op's; null when this build has none by it */
export async function readExampleDocument(id: string): Promise<unknown> {
  if (id.startsWith(OP_EXAMPLE)) return readDocExample(id.slice(OP_EXAMPLE.length));
  return (await examples.find(example => example.id === id)?.load()) ?? null;
}
