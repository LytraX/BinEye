/**
 * An unexpected `console.error` or `console.warn` fails its test (jest.config.ts's
 * setupFilesAfterEnv), so a passing run prints none. A test that causes one on purpose stands in for
 * it and checks it: `jest.spyOn(console, 'warn').mockImplementation(() => undefined)`.
 *
 * One that comes after its test ended is counted at the next check, named by the test it came in.
 */
const util = require('node:util');

const unexpected = [];

for (const method of ['error', 'warn']) {
  const guard = (...args) => {
    const test = expect.getState().currentTestName ?? 'outside a test';
    const at = new Error().stack?.split('\n').slice(2, 8).join('\n');
    unexpected.push(`console.${method} in "${test}":\n${util.format(...args)}\n${at}`);
  };
  console[method] = guard;
}

function check() {
  if (!unexpected.length) return;
  const texts = unexpected.splice(0);
  throw new Error(`Unexpected console output\n\n${texts.join('\n\n')}`);
}

afterEach(check);
afterAll(check);
