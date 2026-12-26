// `npm run check`: package.json's checks side by side, so it takes as long as the slowest. The output
// of one comes whole when it ends, and of those that failed at the end.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run it as npm run check');

const cores = availableParallelism();
// Each of ESLint's workers loads the types of the whole project (about 2.5 GB), and the tests run beside them
const lintWorkers = Math.min(4, Math.floor(cores / 4));
const CHECKS = [
  ['check-comments'],
  ['check-colours'],
  ['check-op-docs'],
  ['check-docs'],
  ['typecheck'],
  ['lint', '--', '--concurrency', lintWorkers > 1 ? `${lintWorkers}` : 'off'],
  ['test'],
];

function run([script, ...args]) {
  const start = performance.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, [npm, 'run', script, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.stdout.isTTY ? { FORCE_COLOR: '1', ...process.env } : process.env,
    });
    const output = [];
    child.stdout.on('data', data => output.push(data));
    child.stderr.on('data', data => output.push(data));
    child.on('error', error => output.push(Buffer.from(`${error}\n`)));
    child.on('close', code => {
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      const result = { script, seconds, ok: code === 0, output: Buffer.concat(output) };
      if (result.ok) process.stdout.write(result.output);
      console.log(`${script}: ${result.ok ? 'ok' : 'FAILED'} (${seconds} s)`);
      resolve(result);
    });
  });
}

// Side by side on a few cores, the tests come too close to their time limit
const results = [];
if (cores < 8) for (const check of CHECKS) results.push(await run(check));
else results.push(...(await Promise.all(CHECKS.map(run))));

const failed = results.filter(result => !result.ok);
for (const { script, output } of failed) {
  console.log(`\n--- ${script}`);
  process.stdout.write(output);
}
if (failed.length) {
  console.log(`\nFAILED: ${failed.map(result => result.script).join(', ')}`);
  process.exitCode = 1;
}
