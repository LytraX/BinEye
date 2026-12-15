/** The documentation's pages as the build made them: each group is a file, read at its first use */
import { useCallback, useEffect, useState } from 'react';
import { groups, loadGroup } from 'virtual:bineye-docs';
import type { DocPage } from '@shared/docs/page';

const groupOf = new Map(
  Object.entries(groups).flatMap(([group, addresses]) =>
    addresses.map((address): [string, string] => [address, group])
  )
);

export const isDocPage = (address: string) => groupOf.has(address);

/** The groups read so far: a page of one shows at once */
const read = new Map<string, Record<string, DocPage>>();

export type PageState =
  | { kind: 'page'; page: DocPage }
  | { kind: 'unknown' }
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void };

export function useDocPage(address: string): PageState {
  const group = groupOf.get(address);
  // The group that failed, and a count that asks for it again
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const retry = useCallback(() => {
    setFailed(null);
    setTurn(n => n + 1);
  }, []);

  useEffect(() => {
    if (!group || read.has(group)) return;
    let live = true;
    loadGroup[group]().then(
      ({ default: pages }) => {
        read.set(group, pages);
        if (live) setTurn(n => n + 1);
      },
      (error: unknown) => {
        console.error('the documentation', group, error);
        if (live) setFailed(group);
      }
    );
    return () => {
      live = false;
    };
  }, [group, turn]);

  if (!group) return { kind: 'unknown' };
  const page = read.get(group)?.[address];
  if (page) return { kind: 'page', page };
  return failed === group ? { kind: 'failed', retry } : { kind: 'loading' };
}
