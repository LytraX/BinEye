import { z } from 'zod';
import { chainsOf, type ChainDoc, type ManifestDoc } from '@shared/format/bitsmixer';
import { sha256 } from '@shared/format/bitsmixer/sha256';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import type { Viewport } from '@shared/tools/bitsmixer/edit/manifest-glue';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';

const viewport = z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() });
export interface SessionViewFile {
  owner: string;
  /** A browser file handle's revision when the page can read it. */
  sourceStamp?: string;
}

const record = z.object({
  owner: z.string(),
  sourceStamp: z.string().optional(),
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  activeSheet: z.string().optional(),
  sheets: z.record(z.string(), viewport),
  chains: z.record(z.string(), viewport),
});

const revisions = new WeakMap<ManifestDoc, string>();

function revisionOf(file: ManifestDoc): string {
  let revision = revisions.get(file);
  if (revision === undefined) {
    revision = sha256(new TextEncoder().encode(JSON.stringify(file)));
    revisions.set(file, revision);
  }
  return revision;
}

function sameView(a: Viewport, b: Viewport): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

function shownSheet(file: ManifestDoc): string | undefined {
  return file.sheets.find(sheet => sheet.id === file.activeSheet)?.id ?? file.sheets[0]?.id;
}

/** Only the view fields that differ from the file, keyed by sheet and chain version. */
export function captureSessionView(
  key: SessionViewFile,
  file: ManifestDoc,
  activeId: string,
  sheets: readonly DocSheet[],
  versions: readonly ChainDoc[]
): string | null {
  const sheetViews = new Map(sheets.map(s => [s.id, s.viewport]));
  const keptSheets = file.sheets.flatMap(sheet => {
    const view = sheetViews.get(sheet.id);
    return view && !sameView(view, { ...sheet.pan, zoom: sheet.zoom }) ? [[sheet.id, view]] : [];
  });
  const chainViews = new Map(versions.map(v => [versionKey(v), v.view]));
  const keptChains = chainsOf(file.chains).entries.flatMap(entry => {
    if (!('definition' in entry)) return [];
    const key = versionKey(entry.definition);
    const before = entry.definition.view;
    const view = chainViews.get(key);
    if (!view) return [];
    const current = { ...view.pan, zoom: view.zoom };
    return sameView(current, { ...before.pan, zoom: before.zoom }) ? [] : [[key, current]];
  });
  const activeSheet =
    activeId !== shownSheet(file) && file.sheets.some(s => s.id === activeId)
      ? activeId
      : undefined;
  if (!activeSheet && !keptSheets.length && !keptChains.length) return null;
  return JSON.stringify({
    ...key,
    revision: revisionOf(file),
    activeSheet,
    sheets: Object.fromEntries(keptSheets),
    chains: Object.fromEntries(keptChains),
  });
}

/** Apply a kept view to the same file revision, leaving unknown sheets and chain versions alone. */
export function applySessionView(
  key: SessionViewFile,
  file: ManifestDoc,
  raw: string
): ManifestDoc {
  const result = record.safeParse(JSON.parse(raw));
  if (!result.success) return file;
  const kept = result.data;
  if (key.owner !== kept.owner || revisionOf(file) !== kept.revision) return file;
  if (key.sourceStamp && kept.sourceStamp && key.sourceStamp !== kept.sourceStamp) return file;
  const sheetViews = new Map(Object.entries(kept.sheets));
  const chainViews = new Map(Object.entries(kept.chains));
  let changed = false;
  const sheets = file.sheets.map(sheet => {
    const view = sheetViews.get(sheet.id);
    if (!view || sameView(view, { ...sheet.pan, zoom: sheet.zoom })) return sheet;
    changed = true;
    return { ...sheet, zoom: view.zoom, pan: { ...sheet.pan, x: view.x, y: view.y } };
  });
  let chains = file.chains;
  if (chains?.length && chainViews.size) {
    let changedChain = false;
    const entries = chainsOf(chains).entries.map(entry => {
      if (!('definition' in entry)) return entry.raw;
      const def = entry.definition;
      const view = chainViews.get(versionKey(def));
      if (!view || sameView(view, { ...def.view.pan, zoom: def.view.zoom })) return def;
      changedChain = true;
      return {
        ...def,
        view: { ...def.view, zoom: view.zoom, pan: { ...def.view.pan, x: view.x, y: view.y } },
      };
    });
    if (changedChain) {
      chains = entries;
      changed = true;
    }
  }
  const activeSheet = sheets.some(s => s.id === kept.activeSheet)
    ? kept.activeSheet
    : file.activeSheet;
  if (!changed && activeSheet === file.activeSheet) return file;
  return { ...file, sheets, chains, activeSheet };
}
