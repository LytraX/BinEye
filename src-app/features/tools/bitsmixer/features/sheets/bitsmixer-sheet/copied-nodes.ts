/**
 * The sheet's nodes copied, cut and duplicated. What was copied goes on the clipboard as a text
 * (docs/en/architecture/formats/CLIPBOARD.md), and this window keeps it as well: there it's pasted
 * with values of any size, and with links the page can open by itself.
 */
import i18n from 'i18next';
import type { CopyingSheet } from '@features/node-canvas/canvas/copy-nodes';
import { writeCopied } from '@features/node-canvas/canvas/copied-content';
import { isEmbedded, type EmbeddedSourceDoc, type ManifestDoc } from '@shared/format/bitsmixer';
import { writeCopiedNodes } from '@shared/format/bitsmixer/copied-nodes';
import { nodesInFrame } from '@shared/domain/frames';
import type { Rect } from '@shared/domain/placement';
import { readFrames } from '@shared/format/common/frames';
import { copiedDocument, wiresOutside } from '@shared/tools/bitsmixer/edit/copy-nodes';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { showSnack } from '@shared/ui/snack';
import { hexToBytes } from '@shared/utils/hex';
import { isStillOwnCopy } from '@ui/clipboard-kind';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { linkAsFound } from '@/bitsmixer/features/document/links';
import { copiedNumbers } from '@/bitsmixer/features/document/words-links';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { nameHistoryEdit } from '@/bitsmixer/stores/history-hint';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';
import { commitPendingTyping, isOpen, refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  captureSource,
  heldSource,
  sourceForChain,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { addCopies } from './paste-nodes';
import { shownCanvas } from './shown-sheet';
import { keepCopy, lastCopy, placeNow, type TakenNodes } from './taken-nodes';

/** Every node's place, as it's drawn */
function drawnRects(nodes: readonly BmUiNode[]): Map<string, Rect> {
  const drawn = shownCanvas.engine?.getNodeRects();
  return new Map(nodes.map(n => [n.id, drawn?.get(n.id) ?? sheetNodeRect(n)]));
}

type Selected = Pick<
  ReturnType<typeof useSheetStore.getState>,
  'nodes' | 'frames' | 'selected' | 'selectedFrame'
>;

/** The nodes selected; with a frame selected, those in it, so that it comes along */
export function selectedNodes({ nodes, frames, selected, selectedFrame }: Selected) {
  const frame = frames.find(f => f.id === selectedFrame);
  return frame ? nodesInFrame(frame, drawnRects(nodes)) : selected;
}

function taken(ids: readonly string[]): TakenNodes {
  flushInputs();
  commitPendingTyping();
  const shown = useSheetStore.getState();
  const sheet = { ...shown, nodes: copiedNumbers(shown.nodes) };
  const { sources } = useSourceStore.getState();
  const { versions, unreadable } = useChainsStore.getState();
  const document = copiedDocument(
    sheet.zStack.filter(id => ids.includes(id)),
    {
      sheet,
      rects: drawnRects(sheet.nodes),
      sourceOf(id) {
        const source = sources[id];
        return source && (isOpen() ? sourceForChain(source) : linkAsFound(source));
      },
      versions,
      unreadable,
    }
  );
  return {
    document,
    sources: new Map(document.sources.map(({ id }) => [id, sources[id]])),
    docId: documents.docId,
    place: placeNow(),
    wires: wiresOutside(sheet, ids),
  };
}

const embeddedOf = ({ sources }: ManifestDoc): EmbeddedSourceDoc[] => sources.filter(isEmbedded);

/** A value's bytes, when the page has them now */
function bytesAtHand(source: SourceRuntime | undefined): Uint8Array | undefined {
  if (!source) return undefined;
  const { hex, captured } = heldSource(source);
  return captured ?? (hex === undefined ? undefined : hexToBytes(hex));
}

async function readValue(source: SourceRuntime | undefined, size: number) {
  if (!source) return null;
  return captureSource(await runtime.ensureClient(), source, size).catch(() => null);
}

/**
 * The text for the clipboard. The page reads an entry's bytes only after the copy's own event, so
 * they come in a second text, put there once they're read
 */
function copy(ids: readonly string[]): string {
  const nodes = taken(ids);
  const own = keepCopy(nodes);
  const id = crypto.randomUUID();
  const { document, sources } = nodes;
  // The copies of one value share its entry
  const values = [...new Map(embeddedOf(document).map(s => [s.entry, s])).values()];
  const size = values.reduce((sum, source) => sum + source.size, 0);
  const written = (entries: Map<string, Uint8Array> | null) => {
    const given = entries ? { document, entries } : { document: null, entries: new Map() };
    const text = writeCopiedNodes({ id, size, ...given });
    own.texts.push(text);
    return text;
  };
  if (size > inputFileLimit()) return written(null);

  const entries = new Map<string, Uint8Array>();
  const unread = values.filter(source => {
    const bytes = bytesAtHand(sources.get(source.id));
    if (bytes) entries.set(source.entry, bytes);
    return !bytes;
  });
  if (!unread.length) return written(entries);
  void Promise.all(
    unread.map(async source => {
      const bytes = await readValue(sources.get(source.id), source.size);
      if (bytes) entries.set(source.entry, bytes);
    })
  ).then(() => {
    if (lastCopy() !== own || !isStillOwnCopy()) return;
    const isWhole = entries.size === values.length;
    if (!isWhole || !writeCopied(written(entries), ids.length))
      showSnack(i18n.t('tools.bitsmixer.sheet.copiedHere'));
  });
  return written(null);
}

function remove(ids: readonly string[]): void {
  nameHistoryEdit('cut');
  const copied = lastCopy();
  if (copied) copied.isMoved = true;
  const frames = readFrames(copied?.document.sheets[0].frames);
  const sheet = useSheetStore.getState();
  sheet.removeNodes(ids);
  for (const { id } of frames) sheet.removeFrame(id);
}

export const sheetCopies: CopyingSheet = {
  any: () => selectedNodes(useSheetStore.getState()).length > 0,
  selected(how) {
    const selected = selectedNodes(useSheetStore.getState());
    if (how === 'copy' || !selected.length || !shownReadOnly()) return selected;
    refuse();
    return [];
  },
  copy,
  remove,
  duplicate: ids => void addCopies({ ...taken(ids), isHere: true }, 'duplicate'),
};
