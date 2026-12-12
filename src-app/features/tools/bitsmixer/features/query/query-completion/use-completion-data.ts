/**
 * The names a completion offers, read through the engine: the prefix being completed is a hidden Query op
 * (`<query>~complete`, from the same record); its first matches (up to 32) and their members
 * are read with the Tree view's windows (`useRecord`: item pages, 4 KiB blocks of names), never
 * the whole record.
 */
import { useEffect, useState } from 'react';
import {
  FORMAT,
  isComplexKey,
  isContainer,
  keyRange,
  keyTextOf,
  textOf,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { useRecord, type RecordEnd } from '@/bitsmixer/features/tree/use-record';
import type { CompletionData } from '../completion-model';

/** How many of the prefix's matches the names come from, and how many members of each */
const MATCHES_READ = 32;
/** XML's names are the matches' own: more of them are read */
const XML_MATCHES_READ = 256;
const MEMBERS_READ = 512;
/** A name's bytes read at most */
const NAME_READ = 256;

/**
 * The names at the prefix's first matches, read as their windows come; null until they're here.
 * `values`: the matches' values instead of their names (HTML's classes and ids; a class
 * attribute's value split at white space)
 */
export function useCompletionData(
  end: RecordEnd | null,
  values: 'class' | 'id' | null = null
): CompletionData | null {
  const record = useRecord(end);
  const [data, setData] = useState<CompletionData | null>(null);
  // Another prefix: its own names (the same prefix read again after a sync keeps them meanwhile)
  const endKey = end?.node ?? null;
  useEffect(() => setData(null), [endKey]);
  useEffect(() => {
    const t = record.trailer;
    if (!end || !t || record.stale) return;
    const root = record.item(t.root);
    if (!root) {
      record.want([t.root], []);
      return;
    }
    if (!isContainer(root) || root.count === 0) {
      setData({ kind: 'none', names: new Map(), itemNames: [] });
      return;
    }
    // The first matches
    const markup = t.format === FORMAT.xml || t.format === FORMAT.html;
    const n = Math.min(root.count, markup ? XML_MATCHES_READ : MATCHES_READ);
    const matchIdx = Array.from({ length: n }, (_, k) => root.first + k);
    const matches = matchIdx.map(i => record.item(i));
    if (matches.some(m => !m)) {
      record.want(matchIdx, []);
      return;
    }
    const first = matches[0] as RecordItem;
    // XML: the matches' own names (elements, attributes); HTML's too, or their values
    if (first.format === FORMAT.xml || first.format === FORMAT.html) {
      const xnames = new Map<string, number>();
      const missing: { offset: number; length: number }[] = [];
      for (const m of matches as RecordItem[]) {
        if (values) {
          const len = Math.min(m.length, NAME_READ);
          const b = record.bytes(m.offset, len);
          if (!b) {
            missing.push({ offset: m.offset, length: len });
            continue;
          }
          const v = textOf(m, b, len === m.length);
          for (const w of values === 'class' ? v.split(/[\t\n\f\r ]+/) : [v]) {
            if (w) xnames.set(w, (xnames.get(w) ?? 0) + 1);
          }
          continue;
        }
        const r = keyRange(m);
        if (!r) continue;
        const len = Math.min(r.length, NAME_READ);
        const b = record.bytes(r.offset, len);
        if (!b) {
          missing.push({ offset: r.offset, length: len });
          continue;
        }
        const name = keyTextOf(m, b, true);
        xnames.set(name, (xnames.get(name) ?? 0) + 1);
      }
      if (missing.length) {
        record.want([], missing);
        return;
      }
      setData({ kind: 'other', names: xnames, itemNames: [] });
      return;
    }
    // The members wanted: the matches' (objects), or an array's first item's
    const holders: RecordItem[] = [];
    let kind: CompletionData['kind'] = 'other';
    if (first.kind === 'object') {
      kind = 'object';
      holders.push(...(matches as RecordItem[]).filter(m => m.kind === 'object'));
    } else if (first.kind === 'array') {
      kind = 'array';
      if (first.count > 0) {
        const item0 = record.item(first.first);
        if (!item0) {
          record.want([first.first], []);
          return;
        }
        if (item0.kind === 'object') holders.push(item0);
      }
    }
    const memberIdx: number[] = [];
    for (const h of holders) {
      for (let k = 0; k < Math.min(h.count, MEMBERS_READ); k++) memberIdx.push(h.first + k);
    }
    const members = memberIdx.map(i => record.item(i));
    if (members.some(m => !m)) {
      record.want(memberIdx, []);
      return;
    }
    const ranges = (members as RecordItem[]).flatMap(m => {
      const k = keyRange(m);
      return k ? [{ offset: k.offset, length: Math.min(k.length, NAME_READ) }] : [];
    });
    const names = new Map<string, number>();
    const itemNames: string[] = [];
    let k = 0;
    const missing: { offset: number; length: number }[] = [];
    const nameOf = (m: RecordItem): string | null => {
      const r = keyRange(m);
      // A YAML name that is a mapping or a sequence: no path names it
      if (!r || isComplexKey(m)) return null;
      const len = Math.min(r.length, NAME_READ);
      const b = record.bytes(r.offset, len);
      if (!b) {
        missing.push({ offset: r.offset, length: len });
        return null;
      }
      return len === r.length ? keyTextOf(m, b, true) : null;
    };
    for (const h of holders) {
      const seen = new Set<string>();
      for (let j = 0; j < Math.min(h.count, MEMBERS_READ); j++) {
        const name = nameOf(members[k++] as RecordItem);
        if (name === null || seen.has(name)) continue;
        seen.add(name);
        if (kind === 'array') itemNames.push(name);
        else names.set(name, (names.get(name) ?? 0) + 1);
      }
    }
    if (missing.length) {
      record.want([], ranges);
      return;
    }
    setData({ kind, names, itemNames });
    // record.version: a read came
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end, record.trailer, record.version, record.stale, values]);
  return data;
}
