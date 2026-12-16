/** The documentation's pages as the build made them: each group is a file, read at its first use */
import { useEffect, useState } from 'react';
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

async function readGroup(group: string) {
  const { default: pages } = await loadGroup[group]();
  read.set(group, pages);
  return pages;
}

/** Reads a page before it's shown: it's there at the view's first render. Null when there is none */
export async function readPage(address: string): Promise<DocPage | null> {
  const group = groupOf.get(address);
  return group ? (await readGroup(group))[address] : null;
}

export type PageState =
  | { kind: 'page'; page: DocPage }
  | { kind: 'unknown' }
  | { kind: 'loading' }
  | { kind: 'failed' };

export function useDocPage(address: string): PageState {
  const group = groupOf.get(address);
  const [failed, setFailed] = useState<string | null>(null);
  const [, setReads] = useState(0);

  useEffect(() => {
    if (!group || read.has(group)) return;
    let live = true;
    readGroup(group).then(
      () => {
        if (live) setReads(n => n + 1);
      },
      (error: unknown) => {
        console.error('the documentation', group, error);
        if (live) setFailed(group);
      }
    );
    return () => {
      live = false;
    };
  }, [group]);

  if (!group) return { kind: 'unknown' };
  const page = read.get(group)?.[address];
  if (page) return { kind: 'page', page };
  return failed === group ? { kind: 'failed' } : { kind: 'loading' };
}
