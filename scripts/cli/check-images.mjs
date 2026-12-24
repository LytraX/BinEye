// An image of a document, run by the real program: its text and its JSON, its PNG written into a
// file and decoded here, `--format raw` refused, a failing one, and each one's exit code. The
// document is the documentation's example of a Windows bitmap.
//
// Usage: node scripts/cli/check-images.mjs --program <bineye-cli> --work <folder>
//   [--documents <json>]
// `--work` gets the document and the file written. `--documents`: documents.mjs says when it's needed.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { containerBytes } from './container.mjs';
import { exampleDocuments } from './documents.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    documents: { type: 'string' },
  },
});

const EXAMPLE = 'image/make#windows-bitmap';
/** Its pixels from the top left, worked out by hand: black, grey, white over blue, green, red */
const PIXELS = '000000808080ffffff' + '0000ff00ff00ff0000';

if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);
const documents = await exampleDocuments(options.documents);

/** No run takes longer: one that does is stuck */
const TIMEOUT_MS = 60_000;

rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'data'), { recursive: true });
// The program's own data folder is the work folder's: never the user's
const env = {
  ...process.env,
  APPDATA: join(work, 'data'),
  LOCALAPPDATA: join(work, 'data'),
  XDG_DATA_HOME: join(work, 'data'),
  HOME: join(work, 'data'),
};
const document = join(work, 'image.bitsmixer.bineye');
writeFileSync(document, containerBytes(documents[EXAMPLE]));
const run = (...args) => {
  const { status, stdout, stderr } = spawnSync(program, ['run', document, ...args], {
    env,
    timeout: TIMEOUT_MS,
    encoding: 'utf8',
  });
  return { status, out: stdout.trim(), said: stderr.trim() };
};

/** An RGB PNG of 8 bits a channel: its size, and its pixels in hex */
function decode(png) {
  const size = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const kind = png.subarray(24, 29).toString('hex');
  if (kind !== '0802000000') return { size, pixels: `another kind of PNG, ${kind}` };
  const data = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at))
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const rows = inflateSync(Buffer.concat(data));
  const stride = size[0] * 3;
  const pixels = Buffer.alloc(stride * size[1]);
  const paeth = (a, b, c) => {
    const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < size[1]; y++)
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const a = x < 3 ? 0 : pixels[at - 3];
      const b = y ? pixels[at - stride] : 0;
      const c = x < 3 || !y ? 0 : pixels[at - stride - 3];
      const filter = rows[y * (stride + 1)];
      const guess = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
      pixels[at] = rows[y * (stride + 1) + 1 + x] + guess;
    }
  return { size, pixels: pixels.toString('hex') };
}

let failures = 0;
function check(what, ok, got) {
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${what}: ${typeof got === 'string' ? got : JSON.stringify(got)}`
  );
}

const facts = '3 × 2 · BGR 8';
const text = run('--out', 'The result');
check('its text', text.status === 0 && text.out === facts, text);

const json = run('--out', 'The result', '--format', 'json');
const [output] = json.status === 0 ? JSON.parse(json.out).outputs : [];
const picture = { width: 3, height: 2, format: 'bgr8', alpha: false };
check(
  'its JSON',
  output?.type === 'image' && JSON.stringify(output.picture) === JSON.stringify(picture),
  output ?? json
);

const raw = run('--out', 'The result', '--format', 'raw');
const refused = raw.status === 1 && raw.out === '' && raw.said.includes('Encode image');
check('--format raw is refused', refused, raw);

const file = join(work, 'picture.png');
const asked = run('--out', `The result=${file}`);
check('a file only with --allow-writes', asked.status === 4 && !existsSync(file), asked);

const written = run('--out', `The result=${file}`, '--allow-writes');
const png = existsSync(file) ? decode(readFileSync(file)) : written;
const same = png.size?.join() === '3,2' && png.pixels === PIXELS;
check('its PNG in a file', written.status === 0 && same, png);

const short = run('--out', 'The result', '--in', 'Bytes=ff');
const failed = short.status === 1 && short.out === '' && short.said.includes('has 1');
check('a row that isn’t there', failed, short);

console.log(failures ? `${failures} not as expected` : 'all as expected');
process.exit(failures ? 1 : 0);
