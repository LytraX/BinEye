/** Copied nodes added to the sheet, with their sources, chains and frames: all of it, or nothing */
import i18n from 'i18next';
import { FRAME_BAR_HEIGHT, hull, type NodeRects } from '@shared/domain/frames';
import type { Point } from '@shared/domain/geometry';
import { findFreeNear, type Rect } from '@shared/domain/placement';
import {
  isEmbedded,
  type EmbeddedSourceDoc,
  type LinkedFileDoc,
  type ManifestDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer';
import { definitionsOf } from '@shared/format/bitsmixer/chains';
import { loadChainTexts } from '@shared/tools/bitsmixer/projection/inline-data';
import type { LinkPath } from '@shared/format/bitsmixer/schema';
import { FRAME_MIN_WIDTH } from '@shared/format/common/frames';
import { readCopiedNodes, type CopiedNodes } from '@shared/format/bitsmixer/copied-nodes';
import { copiedSheet, placedCopies, copiesInPlace } from '@shared/tools/bitsmixer/edit/copy-nodes';
import { groupsBrought } from '@shared/tools/bitsmixer/edit/variables-edits';
import { isLinkedNumber } from '@shared/tools/bitsmixer/links/words-link';
import { sourceInChain } from '@shared/tools/bitsmixer/edit/chain-values';
import type { LoadedSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { isAfterRequest } from '@shared/tools/bitsmixer/projection/request-press';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { wiredAt } from '@shared/tools/bitsmixer/param-rows';
import { showSnack } from '@shared/ui/snack';
import { formatSize } from '@shared/utils/format-size';
import { dropTaken, takeFile, type TakenFile } from '@/bitsmixer/engine/files';
import { documents } from '@/bitsmixer/features/document/document';
import {
  isLinked,
  linkedRuntime,
  parentDir,
  relativePath,
  resolveAll,
} from '@/bitsmixer/features/document/links';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { getLinkHandle, putLinkHandle } from '@/bitsmixer/features/document/web-storage';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { damagedWords, sayRefused } from '@/bitsmixer/stores/chain-actions';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { rewrittenRef } from '@/bitsmixer/stores/history';
import {
  bringVersions,
  editShownWith,
  isOpen,
  refuse,
  shownReadOnly,
} from '@/bitsmixer/stores/open-chain';
import { newBoundary, selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  emptyInlineSource,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { applyVariables, variablesNow } from '@/bitsmixer/stores/variables';
import { freePlaces, sayFailed } from './add-files';
import { drawnRects, shownCanvas } from './shown-sheet';
import { damagedOf, ownCopy, placeNow, type TakenNodes } from './taken-nodes';

type CornerOf = (size: Pick<Rect, 'width' | 'height'>) => Point;

interface CopiesPlace {
  /** Where the pointer or the middle has something of a size. Without it, a little beside them */
  cornerOf?: CornerOf;
  /**
   * The place of copies with a frame, clear of the nodes and the frames there: what lies in a frame
   * moves with it, so over another one they'd be in both
   */
  freeOf?: (all: Rect, taken: readonly Rect[]) => Point;
}

interface CopiesFrom extends Partial<TakenNodes> {
  document: ManifestDoc;
  /** The bytes that came with them, by the entries' names */
  entries?: CopiedNodes['entries'];
  /** What this window put on the clipboard, for a value that its document hasn't got any more */
  text?: string;
  /** Those that were copied, as they're drawn */
  rects?: NodeRects;
  /** They are of the document that is open, and it still has all their values */
  isHere: boolean;
}

/** `isMiddle`: nobody pointed at the place */
export async function pasteNodes(
  text: string,
  cornerOf: CornerOf,
  isMiddle = false
): Promise<void> {
  const place: CopiesPlace = {
    cornerOf,
    freeOf: isMiddle ? (all, taken) => findFreeNear(all, taken, cornerOf(all)) : undefined,
  };
  if (shownReadOnly()) return refuse();
  const own = ownCopy(text);
  if (own?.place.load === placeNow().load)
    return addCopies({ ...own, text, isHere: true }, 'paste', place);

  const read = readCopiedNodes(text, { isEffectOp: op => specOf(op)?.purity === 'effect' });
  if ('error' in read) {
    const { error } = read;
    const said =
      error.code === 'newerVersion'
        ? i18n.t('tools.bitsmixer.sheet.nodesNewer', { version: error.version })
        : i18n.t('tools.bitsmixer.sheet.nodesDamaged');
    return void showSnack(said, { variant: 'warning' });
  }
  const { document, entries } = read;
  if (!document) return void showSnack(whyWithout(read), { variant: 'warning' });
  return addCopies({ ...own, document, entries, isHere: false }, 'paste', place);
}

/** Why the clipboard has no more of the nodes than that they were copied */
function whyWithout({ size, isUnreadable }: CopiedNodes): string {
  if (isUnreadable) return i18n.t('tools.bitsmixer.sheet.nodesUnreadable');
  const max = inputFileLimit();
  if (size <= max) return i18n.t('tools.bitsmixer.sheet.nodesNotHere');
  return i18n.t('tools.bitsmixer.sheet.nodesTooLarge', {
    size: formatSize(size),
    max: formatSize(max),
  });
}

export async function addCopies(
  from: CopiesFrom,
  how: 'paste' | 'duplicate',
  place: CopiesPlace
): Promise<void> {
  const copied = copiedSheet(from.document, isOpen());
  const isPort = copied.nodes.some(n => n.kind === 'chainInput' || n.kind === 'chainOutput');
  if (isPort && !isOpen())
    return void showSnack(i18n.t('tools.bitsmixer.sheet.portsInChains'), { variant: 'warning' });

  const { loads } = useSheetStore.getState();
  await loadChainTexts(definitionsOf(from.document));
  const made = new Map<string, MadeSource>();
  try {
    for (const ref of from.document.sources) {
      made.set(ref.id, await sourceCopy(ref, from));
    }
  } catch (error) {
    await dropAll(made);
    if (error instanceof DamagedValue) return sayDamaged(copied.nodes, error.source);
    if (!(error instanceof ValueGone)) return sayFailed([error]);
    return void showSnack(i18n.t('tools.bitsmixer.sheet.nodesGone'), { variant: 'warning' });
  }
  if (useSheetStore.getState().loads !== loads) {
    showSnack(i18n.t('tools.bitsmixer.sheet.nodesNotAdded'), { variant: 'warning' });
    return dropAll(made);
  }
  const by = distance(copied, from, place);
  if (!put(copied, made, { by, how, from })) return dropAll(made);
  if (place.freeOf) {
    const frames = copied.frames.map(({ x, y, ...size }) => ({
      x: x + by.x,
      y: y + by.y,
      ...size,
    }));
    if (frames.length) showCopies(frames);
  }
  void resolveAll();
}

/** Brings the copies selected now and their frames into view, or with less room a title and a node */
function showCopies([frame, ...more]: readonly Rect[]): void {
  const { nodes, selected } = useSheetStore.getState();
  requestAnimationFrame(() => {
    const rects = [...drawnRects(nodes.filter(n => selected.includes(n.id))).values()];
    const far = ({ x, y }: Rect) => Math.hypot(x - frame.x, y - frame.y);
    const nearest = [...rects].sort((a, b) => far(a) - far(b)).slice(0, 1);
    const title = { x: frame.x, y: frame.y, width: FRAME_MIN_WIDTH, height: FRAME_BAR_HEIGHT };
    shownCanvas.engine?.revealPlace(hull(frame, ...more, ...rects), hull(title, ...nearest));
  });
}

const dropAll = async (made: ReadonlyMap<string, MadeSource>): Promise<void> => {
  await Promise.all([...made.values()].filter(one => one.isTaken).map(dropTaken));
};

/** How far the copies go, never onto a node that is there */
function distance(
  { nodes, edges, frames }: LoadedSheet,
  { document: { sources }, rects }: CopiesFrom,
  { cornerOf, freeOf }: CopiesPlace
): Point {
  const sheet = useSheetStore.getState();
  const sourceOf = (id: string) => sources.find(s => s.id === id);
  const [first, ...more] = [
    ...nodes.map(n => {
      const isAfter = isAfterRequest({ nodes, edges }, n);
      const size = estimatedSize(n, { sourceOf, wired: wiredAt(edges, n.id), isAfter });
      return rects?.get(n.id) ?? { x: n.x, y: n.y, ...size };
    }),
    ...frames,
  ];
  const all = hull(first, ...more);
  const corner =
    freeOf && frames.length
      ? freeOf(all, [...drawnRects(sheet.nodes).values(), ...sheet.frames])
      : (cornerOf?.(all) ?? all);
  const by = { x: Math.round(corner.x - all.x), y: Math.round(corner.y - all.y) };
  const places = nodes.map(({ x, y }) => ({ x: x + by.x, y: y + by.y }));
  const [free] = freePlaces(places, sheet.nodes);
  return { x: free.x - nodes[0].x, y: free.y - nodes[0].y };
}

/** All in one change; false when the open chain refused it, which it says */
function put(
  copied: ReturnType<typeof copiedSheet>,
  made: ReadonlyMap<string, MadeSource>,
  { by, how, from }: { by: Point; how: 'paste' | 'duplicate'; from: CopiesFrom }
): boolean {
  const { frames, versions, unreadable } = copied;
  // A file that didn't come is one to be chosen
  const nodes = copied.nodes.map(n => {
    if (n.kind === 'file' && n.source && !made.has(n.source)) return { ...n, source: null };
    if (!isLinkedNumber(n) || from.isHere || !n.link.path) return n;
    return { ...n, link: { ...n.link, path: pathHere(n.link.path) } };
  });
  let ids: string[] = [];
  const add = () => {
    // A definition has no variables: with a node of them the paste is refused
    const brought = isOpen()
      ? { nodes, edges: copied.edges }
      : groupsBrought(variablesNow(), { nodes, edges: copied.edges, variables: copied.variables });
    for (const { id, source } of made.values()) useSourceStore.getState().put(id, source);
    let sheet = useSheetStore.getState();
    const placed = placedCopies(
      { nodes: brought.nodes, edges: brought.edges, frames },
      {
        nodes: sheet.nodes,
        frames: sheet.frames,
        nextId: sheet.nextId,
        by,
        sourceOf: id => made.get(id)?.id ?? emptyInlineSource('text'),
        boundary: newBoundary,
      }
    );
    if (!placed) return;
    if ('variables' in brought && brought.variables !== variablesNow()) {
      applyVariables({ variables: brought.variables });
      sheet = useSheetStore.getState();
    }
    const { wires, place, isMoved = false } = from;
    const isSameSheet = from.isHere && place?.sheet === placeNow().sheet;
    sheet.addPlaced(
      wires && isSameSheet ? copiesInPlace(sheet, placed, wires, isMoved) : placed,
      how
    );
    ids = placed.nodes.map(n => n.id);
  };
  if (isOpen()) {
    if (!editShownWith(add, body => body, versions)) return false;
  } else {
    if (versions.length) bringVersions(versions[0], versions.slice(1));
    add();
  }
  useChainsStore.getState().addUnreadable(unreadable);
  useSheetStore.getState().setSelected(ids);
  selectionSettled();
  return true;
}

// ---- their sources --------------------------------------------------------------------------------

interface MadeSource extends TakenFile {
  /** The engine opened a file for it */
  isTaken?: boolean;
}

/** A source of the copies' own */
async function sourceCopy(ref: SourceDoc, from: CopiesFrom): Promise<MadeSource> {
  const known = from.sources?.get(ref.id);
  if (isOpen()) return inChain(ref, known, from);
  if (isLinked(ref)) return linkCopy(ref, known, from);
  if (from.isHere && known) return sameValue(ref, known, from);
  if (isEmbedded(ref)) return embeddedCopy(ref, bytesThatCame(ref, from));
  return inDocument({ ...ref, id: useSourceStore.getState().newId() });
}

const inDocument = (ref: SourceDoc): MadeSource => ({
  id: ref.id,
  source: documents.runtimeOf(ref),
});

class ValueGone extends Error {}

/** In a chain nothing would tell that a value is damaged, so none is copied into one */
class DamagedValue extends Error {
  constructor(readonly source: string) {
    super();
  }
}

function sayDamaged(nodes: readonly BmUiNode[], source: string): void {
  const node = nodes.find(n => nodeSources(n).includes(source));
  if (node) sayRefused(damagedWords(node));
}

function bytesThatCame(ref: EmbeddedSourceDoc, { entries, text }: CopiesFrom): Uint8Array {
  const came = entries ? { entries } : readCopiedNodes(text ?? '');
  const bytes = 'entries' in came ? came.entries.get(ref.entry) : undefined;
  if (!bytes) throw new ValueGone();
  return bytes;
}

/** The document has the value: the copy names the same entry */
async function sameValue(
  ref: SourceDoc,
  known: SourceRuntime,
  from: CopiesFrom
): Promise<MadeSource> {
  const id = useSourceStore.getState().newId();
  const made = inDocument({ ...rewrittenRef(known.ref), id });
  if (made.source.value || !known.value) return made;
  // Not written into the working copy yet
  if (!isEmbedded(ref) || !('entry' in known.value))
    return { id, source: { ...known, ref: made.source.ref } };
  return embeddedCopy(ref, bytesThatCame(ref, from));
}

/** A chain's constants are in its definition */
async function inChain(
  ref: SourceDoc,
  known: SourceRuntime | undefined,
  from: CopiesFrom
): Promise<MadeSource> {
  if (from.damaged?.has(ref.id)) throw new DamagedValue(ref.id);
  if (from.isHere && known && (await damagedOf(new Map([[ref.id, known]]))).size)
    throw new DamagedValue(ref.id);
  const id = useSourceStore.getState().newId();
  if (!isEmbedded(ref)) return inDocument({ ...ref, id });
  const now = from.isHere && known && (await readValue(known, ref.size));
  return inDocument({ ...(await sourceInChain(ref, now || bytesThatCame(ref, from))), id });
}

async function embeddedCopy(ref: EmbeddedSourceDoc, bytes: Uint8Array): Promise<MadeSource> {
  const name = ref.name ?? '';
  const file = new File([Uint8Array.from(bytes)], name);
  const taken = await takeFile('file', { source: file, name }, { withoutOrigin: true, keep: true });
  const { id, source } = taken;
  if (!isEmbedded(source.ref)) return { ...taken, isTaken: true };
  const { entry, masking } = source.ref;
  // The bytes have the edits that its own document keeps as a patch
  const whole = refWithPatch({ ...ref, id, entry, masking }, [], ref.size);
  return { id, source: { ...source, ref: whole }, isTaken: true };
}

/** Looked for again, by the rules of this document: nothing is approved by what the clipboard says */
async function linkCopy(
  ref: LinkedFileDoc,
  known: SourceRuntime | undefined,
  { docId, isHere }: CopiesFrom
): Promise<MadeSource> {
  const id = useSourceStore.getState().newId();
  // A Save As into another folder has led the document's links there since the copy
  const own = isHere && known && rewrittenRef(known.ref);
  const next =
    own && isLinked(own)
      ? { ...own, id }
      : { ...ref, id, ...(ref.path && { path: pathHere(ref.path) }) };
  if (documents.host !== 'web' || !known || docId === undefined)
    return { id, source: linkedRuntime(next) };
  const kept = await getLinkHandle(docId, known.ref.id, ref);
  if (kept) await putLinkHandle(documents.docId, id, next, kept.handle);
  // A browser without handles has the file for as long as the page is open
  else if (isHere) return { id, source: { ...known, ref: next } };
  return { id, source: linkedRuntime(next) };
}

/** The file's place from this document's folder: from the other's, it can be another file */
function pathHere({ relative: _elsewhere, ...path }: LinkPath): LinkPath {
  void _elsewhere;
  const { path: docPath } = useDocStore.getState();
  const { absolute, platform } = path;
  if (!docPath || !absolute) return path;
  const relative = relativePath(parentDir(docPath), absolute, platform === 'windows');
  return relative ? { ...path, relative } : path;
}
