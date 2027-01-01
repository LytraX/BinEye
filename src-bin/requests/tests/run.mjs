// The tests of the requests a user sends (src-bin/requests), with a server of their own: nothing
// leaves this computer.
//
//   node src-bin/requests/tests/run.mjs <requests-tests>   exits 0 when all pass
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServers } from './server.mjs';

const [program] = process.argv.slice(2);
if (!program) throw new Error('run.mjs <requests-tests>');
const exe = path.resolve(program);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bineye-requests-'));
let servers;
try {
  const made = spawnSync(exe, ['--certificates', folder], { stdio: 'inherit' });
  if (made.status !== 0) throw new Error(`no certificates: ${made.status ?? made.error}`);
  const read = name => fs.readFileSync(path.join(folder, name));
  const keys = Object.fromEntries(
    ['good', 'expired', 'future', 'other', 'self'].map(name => [
      name,
      { key: read(`${name}.key`), cert: read(`${name}.pem`) },
    ])
  );
  servers = await startServers({
    keys: { ...keys, old: { ...keys.good, maxVersion: 'TLSv1.1', minVersion: 'TLSv1' } },
  });
  const world = path.join(folder, 'world.txt');
  const lines = Object.entries(servers.ports).map(([name, port]) => `${name} ${port}`);
  fs.writeFileSync(world, `${lines.join('\n')}\n`);
  // Not spawnSync: the server answers in this process
  process.exitCode = await new Promise(done => {
    const child = spawn(exe, ['--world', folder], { stdio: 'inherit' });
    child.on('close', code => done(code ?? 1)).on('error', () => done(1));
  });
} finally {
  servers?.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
