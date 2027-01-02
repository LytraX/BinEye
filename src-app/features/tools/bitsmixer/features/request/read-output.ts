/** All of an output's value, for what the page itself sends on; `shown`: the secrets it may be of */
import type { PortRef } from '@shared/domain/edges';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError, isHeldBack, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';

const WINDOW = 256 << 10;

async function readAll(client: BmClient, node: string, port: string, options: object) {
  const parts: Uint8Array[] = [];
  for (let at = 0; ; ) {
    const asked = client.request(node, port, at, WINDOW, { ...options, priority: 3 });
    const { bytes, size } = await asked.result;
    parts.push(bytes);
    at += bytes.length;
    if (!bytes.length || at === size) break;
  }
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (whole.set(part, at), at + part.length), 0);
  return whole;
}

export const readOutput = async (
  node: string,
  port: string,
  shown: readonly string[] = []
): Promise<Uint8Array> => readAll(await runtime.ensureClient({ now: true, shown }), node, port, {});

/** The same of a node on the tab's own sheet, also while a chain on it is open */
export const readOnTab = async (
  node: string,
  port: string,
  shown: readonly string[] = []
): Promise<Uint8Array> => readAll(await runtime.engineClient(), node, port, { now: true, shown });

const LARGE_WINDOW = 1 << 20;

/**
 * Resolves once the engine has computed all of an output on the tab's own sheet, a covered one too:
 * the host takes a value only when its end is known. False: it has none
 */
export async function isComputed({ node, port }: PortRef, signal: AbortSignal): Promise<boolean> {
  const client = await runtime.engineClient();
  try {
    for (let at = 0; ; ) {
      const { bytes, size } = await client.request(node, port, at, LARGE_WINDOW, {
        ...{ priority: 3, now: true, runCovered: true },
        signal,
      }).result;
      at += bytes.length;
      if (size !== null || !bytes.length) return true;
    }
  } catch (error) {
    if (signal.aborted || !(error instanceof BmError)) throw error;
    if (isRetryable(error) && !isHeldBack(error)) throw error;
    return !!error.key && errorKind(error.key) === 'covered';
  }
}
