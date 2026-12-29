/**
 * A choice an op makes itself (Parse CSV's Detect): while the parameter holds that value, its
 * field names what the op chose ("Detect: Semicolon"), as the Text view's encoding picker names
 * what Auto found ("Auto: windows-1253"). The op gives its choice on an internal output, computed
 * once in its own run, so the page never decides it again.
 */
import { useEffect, useState } from 'react';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { CONVOLVE, kernelNumbers } from '@shared/tools/bitsmixer/convolve-kernels';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmErrorInfo, BmParam } from '@shared/tools/bitsmixer/client/types';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';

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
 * By op: a number parameter that picks one item of what the op found (PEM decode's Block), the
 * list output that holds them all, and the refusal of a pick past the last, whose `count` value
 * says how many there are. The parameter's stepper shows "1 .. N" and takes no more than N.
 */
export const OP_COUNTS: Readonly<Record<string, { param: string; list: string; refusal: string }>> =
  {
    'encode.pem.decode': {
      param: 'block',
      list: 'labels',
      refusal: 'encode.pem.decode.errors.noBlock',
    },
  };

/**
 * How many there are to pick from: the list's count when the node gave a value; when it was
 * refused for a pick past the last, the count that refusal names; null for any other refusal (an
 * input not wired, a source that failed: no count to trust). Undefined while it isn't known yet
 * (no result, or the list not read): the count shown before stays, so a re-run doesn't blink.
 */
export function opCount(
  nodeId: string,
  result: { error?: BmErrorInfo } | undefined,
  listCount: number | null,
  refusal: string
): number | null | undefined {
  if (!result) return undefined;
  if (!result.error) return listCount ?? undefined;
  const e = result.error;
  if (e.key !== refusal || (e.node !== undefined && e.node !== nodeId)) return null;
  const n = Number(e.values.count);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** A pick's count for one node (null: not watched, or nothing to say), as `opCount` reads it */
export function useOpCount(
  nodeId: string,
  counted: (typeof OP_COUNTS)[string] | null
): number | null {
  const result = useEngineStore(s => s.results[nodeId]);
  const list = useListFacts(nodeId, counted?.list, !!counted && !!result && !result.error);
  const now = counted
    ? opCount(
        nodeId,
        result,
        list.state === 'value' ? list.facts.info.count : null,
        counted.refusal
      )
    : null;
  // The last count known, kept for this node while the next one isn't known yet
  const [held, setHeld] = useState<{ nodeId: string; count: number | null }>({
    nodeId,
    count: null,
  });
  const last = held.nodeId === nodeId ? held.count : null;
  const shown = now === undefined ? last : now;
  if (held.nodeId !== nodeId || held.count !== shown) setHeld({ nodeId, count: shown });
  return shown;
}

/**
 * By op and parameter: the choice that takes a number from another parameter in place of the one the
 * op works out (Make image's Fixed), and that number of the image the op gives
 */
const OP_WORKED_OUT: Readonly<
  Record<
    string,
    Record<string, { value: string; param: string; number: (image: ImageInfo) => number }>
  >
> = {
  'image.raw.make': {
    stride: { value: 'fixed', param: 'rowBytes', number: image => image.rowBytes },
    height: { value: 'fixed', param: 'rows', number: image => image.height },
  },
};

/** The number such a choice set last, by node and parameter: nobody typed it */
const taken = new Map<string, number>();

/** A node's id alone isn't enough: every sheet and every document has its own `n1` */
function takenKey(node: string, param: string): string {
  const { documentLoad, activeId } = useSheetsStore.getState();
  const levels = useOpenChain.getState().levels.map(l => [l.chain, l.instance]);
  return JSON.stringify([documentLoad, activeId, levels, node, param]);
}

/**
 * What choosing `value` also sets, so that it starts from the picture on the screen: the number the
 * op worked out, or the numbers of Convolve's last kernel. The choice left again, that number goes
 * back to its default: left in the document, it would look typed once this page is gone. Null:
 * nothing, as when a number was typed there
 */
export function useWorkedOut(
  nodeId: string | null,
  opId: string,
  param: string,
  current: BmParam | undefined
): (value: string) => Record<string, BmParam> | null {
  const kept = OP_WORKED_OUT[opId]?.[param];
  const image = useImageFacts(nodeId, undefined, !!kept && current !== kept.value, true);
  return value => {
    if (value === current) return null;
    const node = useSheetStore.getState().nodes.find(n => n.id === nodeId);
    if (opId === CONVOLVE && param === 'kernel' && node?.kind === 'op') {
      const of = (id: string) => {
        const now = node.params[id] ?? specOf(opId)?.params.find(p => p.id === id)?.default;
        return typeof now === 'string' ? now : '';
      };
      const weights = kernelNumbers(of('kernel'), value, of('weights'));
      return weights === null ? null : { kernel: value, weights };
    }
    if (!kept) return null;
    const own = specOf(opId)?.params.find(p => p.id === kept.param)?.default;
    if (node?.kind !== 'op' || typeof own !== 'number') return null;
    const key = takenKey(node.id, kept.param);
    const number = node.params[kept.param] ?? own;
    if (value !== kept.value)
      return number !== own && number === taken.get(key)
        ? { [param]: value, [kept.param]: own }
        : null;
    if (!image || number !== own) return null;
    taken.set(key, kept.number(image));
    return { [param]: value, [kept.param]: kept.number(image) };
  };
}
