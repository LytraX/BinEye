/** What is on the clipboard as nodes of the sheet (pasted.ts tells what it is) */
import i18n from 'i18next';
import { copiedText } from '@features/node-canvas/canvas/copied-content';
import { heldCorner } from '@features/node-canvas/canvas/drop-place';
import type { Taken } from '@features/node-canvas/canvas/paste-command';
import type { Point } from '@shared/domain/geometry';
import { CHAIN_CONSTANT_MAX_BYTES } from '@shared/format/bitsmixer/chains';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { withLook } from '@shared/tools/bitsmixer/edit/input-value';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { showSnack } from '@shared/ui/snack';
import { formatSize } from '@shared/utils/format-size';
import { bytesToHex } from '@shared/utils/hex';
import { isFile } from '@shared/utils/is-file';
import { takeFile } from '@/bitsmixer/engine/files';
import { givenFiles, hostGivesFiles, type HostFile } from '@/bitsmixer/engine/given-files';
import { NEW_INPUT_NAME } from '@/bitsmixer/features/nodes/node-look';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { MEMORY_EDIT_MAX } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { isOpen, refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { addFiles, addSelected, askWhere, isStillShown, sayFailed } from './add-files';
import { keepHandles } from './drop-files';
import { DROP_STEP } from './file-drop';
import { pasteNodes } from './paste-nodes';
import { pastedKind } from './pasted';
import { toDocument } from './to-document';

/** Where a paste goes, in the sheet's coordinates: at the pointer, or in the middle of what shows */
export interface PastePlace {
  point: Point;
  isMiddle: boolean;
}

const cornerOf = (node: NewNode, place: PastePlace): Point => cornerFor(estimatedSize(node), place);

function cornerFor(
  size: { width: number; height: number },
  { point, isMiddle }: PastePlace
): Point {
  if (!isMiddle) return heldCorner(point, size);
  return {
    x: Math.round(point.x - size.width / 2),
    y: Math.round(point.y - size.height / 2),
  };
}

/** The clipboard's content, in the paste's own event; whether there was anything to take */
export function pasteContent(data: DataTransfer, place: PastePlace): Taken {
  const nodes = copiedText(data);
  if (nodes !== null) {
    void toDocument(placed =>
      pasteNodes(nodes, size => placed(cornerFor(size, place)), place.isMiddle)
    );
    return true;
  }
  const { handles, onFile } = keepHandles();
  const pasted = pastedKind(data, onFile);
  if (!pasted) return hostGivesFiles() && pasteUnsaid(data, place);
  if (pasted.kind === 'text')
    void toDocument(placed => addText(pasted.text, pasted.hex, place, placed));
  else if (pasted.kind === 'picture') addPicture(pasted.file, place);
  else {
    askWhere(pasted.files, 'clipboard');
    addCopied(pasted.files, pasted.folders, place, handles);
  }
  return true;
}

/**
 * WebKitGTK's paste says nothing of a picture, and of files only that there are some. The page may
 * read the picture in the paste's own event, without asking the user; the host knows the files
 */
async function pasteUnsaid(data: DataTransfer, place: PastePlace): Promise<boolean> {
  if (Array.from(data.types).includes('text/uri-list')) {
    const { files, folders } = await givenFiles('clipboard');
    addCopied(files, folders, place);
    return files.length + folders > 0;
  }
  const picture = await copiedPicture().catch(() => null);
  if (picture) addPicture(picture, place);
  return picture !== null;
}

async function copiedPicture(): Promise<Blob | null> {
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find(type => type.startsWith('image/'));
    if (type) return item.getType(type);
  }
  return null;
}

function addPicture(picture: Blob, place: PastePlace): void {
  const file = isFile(picture) ? picture : new File([picture], '', { type: picture.type });
  const at = cornerOf({ kind: 'file' }, place);
  void addFiles([{ file, at, picture: pictureName(file.type) }]);
}

function addCopied(
  files: readonly (File | HostFile)[],
  folders: number,
  place: PastePlace,
  handles?: ReturnType<typeof keepHandles>['handles']
): void {
  if (folders) showSnack(i18n.t('tools.bitsmixer.sheet.pasteFolders', { count: folders }));
  if (!files.length) return;
  const { x, y } = cornerOf({ kind: 'file' }, place);
  void addFiles(
    files.map((file, i) => ({
      file,
      at: { x, y: y + i * DROP_STEP },
      handle: isFile(file) ? handles?.get(file) : undefined,
    }))
  );
}

/** The ends of names that aren't their type's own */
const ENDS: Record<string, string> = { jpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico' };

function pictureName(type: string): string {
  const format = type.slice('image/'.length).toLowerCase();
  return `${i18n.t('tools.bitsmixer.sheet.pastedPicture')}.${ENDS[format] ?? format}`;
}

/** An Input with the text, its line ends as a text field takes them, or with the bytes it says */
async function addText(
  text: string,
  hex: Uint8Array | null,
  place: PastePlace,
  placed: (at: Point) => Point
): Promise<void> {
  if (shownReadOnly()) return refuse();
  const bytes = hex ?? new TextEncoder().encode(text.replace(/\r\n?/g, '\n'));
  const mode = hex ? 'hex' : 'text';
  await addInput(bytes, mode, size => placed(cornerFor(size, place)));
}

/** A new Input that holds the bytes, or what is in the way of it said */
export async function addInput(
  bytes: Uint8Array,
  mode: 'hex' | 'text',
  cornerAt: (size: { width: number; height: number }) => Point
): Promise<void> {
  if (isOpen() && bytes.length > CHAIN_CONSTANT_MAX_BYTES)
    return refuse({
      key: 'tools.bitsmixer.chainEdit.refused.constant',
      values: { label: NEW_INPUT_NAME, bytes: bytes.length },
    });
  const node: NewNode = { kind: 'input', mode };
  const at = cornerAt(estimatedSize(node));
  if (bytes.length <= MEMORY_EDIT_MAX) {
    const fill = (id: string) => {
      const added = useSheetStore.getState().nodes.find(n => n.id === id);
      if (added?.kind === 'input') setTyped(added.source, bytesToHex(bytes), mode);
    };
    return addSelected([{ node, at, fill }]);
  }
  const max = inputFileLimit();
  if (bytes.length > max) {
    const sizes = { size: formatSize(bytes.length), max: formatSize(max) };
    showSnack(i18n.t('tools.bitsmixer.sheet.textTooLarge', sizes), { variant: 'warning' });
    return;
  }
  // More than an Input edits in memory: an entry of the document, as a loaded file of that size is
  const { loads } = useSheetStore.getState();
  try {
    const file = new File([bytes as Uint8Array<ArrayBuffer>], '');
    const taken = await takeFile('input', { source: file, name: '' }, { withoutOrigin: true });
    if (!(await isStillShown(loads, [taken]))) return;
    const { id: source, source: value } = taken;
    const fill = (id: string) => {
      const ref = mode === 'hex' ? withLook(value.ref, { ...lookOf(value.ref), mode }) : value.ref;
      useSourceStore.getState().put(source, { ...value, ref });
      useSheetStore.getState().setSource(id, source);
    };
    addSelected([{ node, at, fill }]);
  } catch (error) {
    sayFailed([error]);
  }
}
