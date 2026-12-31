/**
 * A step of a walk that would call itself once per node, as a generator: it yields the key of what
 * it needs the result of, is given that result, and returns its own
 */
export type DeepWalk<K, V> = Generator<K, V, V>;

/**
 * Runs such a walk however deep it goes: plain calls run out of the browser's stack in a row of
 * some thousand nodes. The steps run in the order plain calls would. `known`: a result that is there
 * already, or undefined, for which `walk` makes a step
 */
export function walkDeep<K, V>(
  first: DeepWalk<K, V>,
  walk: (key: K) => DeepWalk<K, V>,
  known?: (key: K) => V | undefined
): V {
  const steps = [first];
  // What the last step gave; the first `next` of a generator takes none
  let given!: V;
  while (steps.length) {
    const step = steps[steps.length - 1].next(given);
    if (step.done) {
      steps.pop();
      given = step.value;
      continue;
    }
    const found = known?.(step.value);
    if (found === undefined) steps.push(walk(step.value));
    else given = found;
  }
  return given;
}
