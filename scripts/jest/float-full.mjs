// `npm run test:float-full`: the float core's tests with the full sample plan, every case of
// `arith-samples.test.ts` instead of its default stride (FLOAT_OPERATION.md, "The test plan").
// Node sets FLOAT_SAMPLES for jest, so the script runs the same from cmd, PowerShell and sh.
// Extra arguments go to jest: `npm run test:float-full -- --verbose`.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const jest = createRequire(import.meta.url).resolve('jest/bin/jest');
const { status, error } = spawnSync(
  process.execPath,
  [jest, 'src-shared/typescript/utils/float', ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, FLOAT_SAMPLES: 'full' } }
);

if (error) {
  console.error(error);
}

process.exit(status ?? 1);
