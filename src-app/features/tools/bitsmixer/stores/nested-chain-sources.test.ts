/**
 * An Input added inside a definition, with another definition opened over that one: its source stays
 * the definition's, and never becomes the document's.
 */
import '@i18n';
import '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import { parsed } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { createManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { collapse } from './chain-actions';
import {
  applyHistory,
  flushHistory,
  historyDirty,
  historySnapshot,
  historyStepIds,
  markHistorySaved,
} from './history';
import { goTo, isScopedSource, leaveForNow, openInstance, up, useOpenChain } from './open-chain';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';

const sheet = useSheetStore.getState;
const written = () => JSON.parse(documents.copyNow().content) as ManifestDoc;
const asSaved = () =>
  (
    documents as unknown as { current(fold: string, target: string): { manifest: ManifestDoc } }
  ).current('all', 'save').manifest;
const open = (manifest: ManifestDoc) =>
  (documents as unknown as { show(m: ManifestDoc, renew: boolean): void }).show(manifest, false);

/** A chain, whose definition holds an instance of another and an Input with `text`, is shown */
function insideOuter(text: string): { source: string; inner: string } {
  goTo(0);
  open(parsed(createManifest('d')));
  sheet().addNode({ kind: 'op', op: 'encode.hex.encode' }, { x: 0, y: 0 });
  collapse([sheet().nodes[0].id]);
  up();
  collapse([sheet().nodes[0].id]);
  flushHistory();
  const id = sheet().addNode({ kind: 'input' }, { x: 0, y: 300 });
  flushHistory();
  const { source } = sheet().nodes.find(n => n.id === id) as { source: string };
  useSourceStore.getState().put(source, {
    ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: text },
    state: 'ready',
    value: { hex: Buffer.from(text).toString('hex') },
    size: text.length,
  });
  documents.copyNow();
  flushHistory();
  markHistorySaved(historySnapshot());
  return { source, inner: sheet().nodes.find(n => n.kind === 'chain')?.id ?? '' };
}

it('a chain opened inside a chain changes nothing', () => {
  const { source, inner } = insideOuter('secret');
  const steps = historyStepIds();
  for (const move of [() => openInstance(inner), up, () => openInstance(inner), () => goTo(0)]) {
    move();
    flushHistory();
    expect(historyStepIds()).toEqual(steps);
    expect(historyDirty()).toBe(false);
    expect(written().sources).toEqual([]);
    if (useOpenChain.getState().levels.length) expect(isScopedSource(source)).toBe(true);
  }
  expect(useSourceStore.getState().sources).toEqual({});
});

it('nor does leaving the definitions for a moment', () => {
  const { source, inner } = insideOuter('secret');
  openInstance(inner);
  const back = leaveForNow();
  expect(isScopedSource(source)).toBe(true);
  expect(written().sources).toEqual([]);
  back();
  flushHistory();
  expect(historyDirty()).toBe(false);
  goTo(0);
  expect(isScopedSource(source)).toBe(false);
});

it('a source that no node uses is left out of the saved file, and stays for undo', () => {
  goTo(0);
  const text = (id: string, value: string) =>
    ({ id, kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value }) as const;
  const manifest = createManifest('d');
  const input = { id: 'n1', type: 'input', x: 0, y: 0, source: 'src-1' };
  // A node of a newer version, which names its source in a place of its own
  const newer = { id: 'n2', type: 'later', x: 0, y: 300, reads: { from: ['src-2'] } };
  open(
    parsed({
      ...manifest,
      sheets: [{ ...manifest.sheets[0], nodes: [input, newer] }],
      sources: [text('src-1', 'one'), text('src-2', 'two'), text('own-1', 'left over')],
    })
  );
  const ids = () => asSaved().sources.map(({ id }) => id);
  expect(ids()).toEqual(['src-1', 'src-2']);
  expect(Object.keys(useSourceStore.getState().sources)).toContain('own-1');
  sheet().removeNodes(['n1']);
  flushHistory();
  expect(ids()).toEqual(['src-2']);
  applyHistory('undo');
  expect(ids()).toEqual(['src-1', 'src-2']);
});
