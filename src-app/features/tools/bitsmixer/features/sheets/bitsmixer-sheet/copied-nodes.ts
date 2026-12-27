/**
 * The sheet's nodes copied, cut and duplicated. What was copied goes on the clipboard as a text
 * (docs/en/architecture/formats/CLIPBOARD.md), and this window keeps it as well: there it's pasted
 * with values of any size, and with links the page can open by itself.
 */
import i18n from 'i18next';
import type { CopyingSheet } from '@features/node-canvas/canvas/copy-nodes';
import { writeCopied } from '@features/node-canvas/canvas/copied-content';
import {
  isEmbedded,
  type EmbeddedSourceDoc,
  type ManifestDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import { writeCopiedNodes } from '@shared/format/bitsmixer/copied-nodes';
import { nodesInFrame, placeBeside } from '@shared/domain/frames';
import { readFrames } from '@shared/format/common/frames';
import { copiedDocument, wiresOutside } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { showSnack } from '@shared/ui/snack';
import { hexToBytes } from '@shared/utils/hex';
import { isStillOwnCopy } from '@ui/clipboard-kind';
import { documents } from '@/bitsmixer/features/document/document';
import { linkAsFound } from '@/bitsmixer/features/document/links';
import { copiedNumbers } from '@/bitsmixer/features/document/words-links';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { isDamaged } from '@/bitsmixer/stores/damaged-values';
import { nameHistoryEdit } from '@/bitsmixer/stores/history-hint';
import { commitPendingTyping, isOpen, refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  heldSource,
  sourceForChain,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { addCopies } from './paste-nodes';
import { drawnRects } from './shown-sheet';
import { keepCopy, lastCopy, placeNow, type TakenNodes } from './taken-nodes';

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
      isFrameChosen: sheet.selectedFrame !== null,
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
  const read = lastCopy()?.read.get(source.ref);
  if (read) return read;
  const { hex, captured } = heldSource(source);
  return captured ?? (hex === undefined ? undefined : hexToBytes(hex));
}

/**
 * The text for the clipboard. The page reads an entry's bytes only after the copy's own event, so
 * they come in a second text, put there once they're read
 */
function copy(ids: readonly string[]): string {
  const nodes = taken(ids);
  void sayDamaged(nodes);
  const id = crypto.randomUUID();
  const { document, sources } = nodes;
  // The copies of one value share its entry
  const values = [...new Map(embeddedOf(document).map(s => [s.entry, s])).values()];
  const size = values.reduce((sum, source) => sum + source.size, 0);
  const isTooLarge = size > inputFileLimit();
  const entries = new Map<string, Uint8Array>();
  const read = new Map<SourceDoc, Uint8Array>();
  const have = (value: EmbeddedSourceDoc, bytes: Uint8Array | null | undefined): boolean => {
    const source = sources.get(value.id);
    if (!source || !bytes) return false;
    entries.set(value.entry, bytes);
    read.set(source.ref, bytes);
    return true;
  };
  const unread = isTooLarge
    ? []
    : values.filter(value => !have(value, bytesAtHand(sources.get(value.id))));

  const own = keepCopy(nodes, read);
  const written = (what: 'whole' | 'without' | 'unreadable') => {
    const isWhole = what === 'whole';
    const text = writeCopiedNodes({
      ...{ id, size, isUnreadable: what === 'unreadable' },
      ...{ document: isWhole ? document : null, entries: isWhole ? entries : new Map() },
    });
    own.texts.push(text);
    return text;
  };
  if (isTooLarge) return written('without');
  if (!unread.length) return written('whole');
  void Promise.all(
    unread.map(async value => {
      const source = sources.get(value.id);
      return have(value, source && (await readValue(source, value.size)));
    })
  ).then(got => {
    if (lastCopy() !== own || !isStillOwnCopy()) return;
    const isWhole = got.every(Boolean);
    const isThere = writeCopied(written(isWhole ? 'whole' : 'unreadable'), ids.length);
    if (!isWhole) showSnack(i18n.t('tools.bitsmixer.sheet.nodesUnreadable'));
    else if (!isThere) showSnack(i18n.t('tools.bitsmixer.sheet.copiedHere'));
  });
  return written('without');
}

/** A value goes out as it is: pasted elsewhere, nothing there tells that it's damaged */
async function sayDamaged({ sources }: TakenNodes): Promise<void> {
  await documents.checks.known([...sources.values()].map(({ ref }) => ref));
  if ([...sources.values()].some(one => isDamaged(one)))
    showSnack(i18n.t('tools.bitsmixer.sheet.copiedDamaged'), { variant: 'warning' });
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
  duplicate(ids) {
    const rects = drawnRects(useSheetStore.getState().nodes);
    void addCopies({ ...taken(ids), rects, isHere: true }, 'duplicate', { freeOf: placeBeside });
  },
};
