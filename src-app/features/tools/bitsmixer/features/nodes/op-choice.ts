/**
 * A choice an op makes itself (Parse CSV's Detect): while the parameter holds that value, its
 * field names what the op chose ("Detect: Semicolon"), as the Text view's encoding picker names
 * what Auto found ("Auto: windows-1253"). The op gives its choice on an internal output, computed
 * once in its own run, so the page never decides it again.
 */
import { useEffect, useState } from 'react';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';

/** By op: the parameter, the value that lets the op choose, and the output it names its choice on */
export const OP_CHOICES: Readonly<
  Record<string, { param: string; value: string; port: string; none: string }>
> = {
  'parse.csv.parse': { param: 'delimiter', value: 'detect', port: 'chosen', none: 'none' },
};

const PRIORITY = 4;

/**
 * The op's choice on `port` (null: not watched), read again when the node's value changes; null
 * while it runs, and when it fails (the node's error says why). A choice read for another node,
 * port or value is never shown: the answer is kept with the request it answers.
 *
 * An op may add a word after its choice, how it found it ("semicolon sep": from the file's
 * `sep=` line); `choiceParts` splits the two.
 */
export function useOpChoice(nodeId: string, port: string | null): string | null {
  const key = useEngineStore(s => s.keys[nodeId]);
  const request = port ? JSON.stringify([nodeId, port, key ?? null]) : null;
  const [got, setGot] = useState<{ request: string; chosen: string | null } | null>(null);
  useEffect(() => {
    if (!request || !port) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      let chosen: string | null = null;
      try {
        const w = await client.request(nodeId, port, 0, 64, { priority: PRIORITY }).result;
        chosen = new TextDecoder().decode(w.bytes) || null;
      } catch {
        // The node's error says why
      }
      if (!gone) setGot({ request, chosen });
    });
    return () => {
      gone = true;
    };
  }, [nodeId, port, request]);
  return got !== null && got.request === request ? got.chosen : null;
}

/** A choice's value and the word saying how the op found it, if any ("semicolon sep") */
export function choiceParts(chosen: string): { value: string; how: string | null } {
  const space = chosen.indexOf(' ');
  return space < 0
    ? { value: chosen, how: null }
    : { value: chosen.slice(0, space), how: chosen.slice(space + 1) };
}

/**
 * By op: a number parameter that picks one item of what the op found (PEM decode's Block), and
 * the list output that holds them all. The field says "of N" and takes no more than N.
 */
export const OP_COUNTS: Readonly<Record<string, { param: string; list: string }>> = {
  'encode.pem.decode': { param: 'block', list: 'labels' },
};

/**
 * The count of the op's list on `port` (null: not watched, or not read yet). A run that fails
 * (a block past the end) keeps the last count, so the field still says how many there are.
 */
export function useOpCount(nodeId: string, port: string | null): number | null {
  const result = useEngineStore(s => s.results[nodeId]);
  const list = useListFacts(nodeId, port ?? undefined, !!port && !!result && !result.error);
  const [last, setLast] = useState<number | null>(null);
  const count = list.state === 'value' ? list.facts.info.count : null;
  useEffect(() => {
    if (count !== null) setLast(count);
  }, [count]);
  return port ? (count ?? last) : null;
}
