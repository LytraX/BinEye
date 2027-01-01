/** All of an output's value, for what the page itself sends on; `shown`: the secrets it may be of */
import { runtime } from '@/bitsmixer/engine/runtime';

const WINDOW = 256 << 10;

export async function readOutput(
  node: string,
  port: string,
  shown: readonly string[] = []
): Promise<Uint8Array> {
  const client = await runtime.ensureClient({ now: true, shown });
  const parts: Uint8Array[] = [];
  for (let at = 0; ; ) {
    const { bytes, size } = await client.request(node, port, at, WINDOW, { priority: 3 }).result;
    parts.push(bytes);
    at += bytes.length;
    if (!bytes.length || at === size) break;
  }
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (whole.set(part, at), at + part.length), 0);
  return whole;
}
