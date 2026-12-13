import type { Example } from './examples';
import { examples } from './examples-library';

export { EXAMPLE_KINDS, toolOfKind, type Example, type ExampleKind } from './examples';
export { examples };

export function findExample(id: string): Example | undefined {
  return examples.find(example => example.id === id);
}
