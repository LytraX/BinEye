/** What is on the clipboard as nodes of the sheet (pasted.ts tells what it is) */
import i18n from 'i18next';
import { heldCorner } from '@features/node-canvas/canvas/drop-place';
import type { Point } from '@shared/domain/geometry';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { withLook } from '@shared/tools/bitsmixer/edit/input-value';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { showSnack } from '@shared/ui/snack';
import { formatSize } from '@shared/utils/format-size';
import { bytesToHex } from '@shared/utils/hex';
import { dropTaken, takeFile } from '@/bitsmixer/engine/files';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { MEMORY_EDIT_MAX } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { inputFileLimit } from '@/bitsmixer/stores/bm-settings';
import { refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { addFiles, addSelected, sayFailed } from './add-files';
import { keepHandles } from './drop-files';
import { DROP_STEP } from './file-drop';
import { pastedKind } from './pasted';

/** Where a paste goes, in the sheet's coordinates: at the pointer, or in the middle of what shows */
export interface PastePlace {
  point: Point;
  isMiddle: boolean;
}

function cornerOf(node: NewNode, { point, isMiddle }: PastePlace): Point {
  const size = estimatedSize(node);
  if (!isMiddle) return heldCorner(point, size);
  return {
    x: Math.round(point.x - size.width / 2),
    y: Math.round(point.y - size.height / 2),
  };
}

/** The clipboard's content, in the paste's own event; whether there was anything to take */
export function pasteContent(data: DataTransfer, place: PastePlace): boolean {
  const { handles, onFile } = keepHandles();
  const pasted = pastedKind(data, onFile);
  if (!pasted) return false;
  const { kind } = pasted;
  if (kind === 'text') {
    void addText(pasted.text, pasted.hex, place);
    return true;
  }
  const at = cornerOf({ kind: 'file' }, place);
  if (kind === 'picture') {
    void addFiles([{ file: pasted.file, at, picture: pictureName(pasted.file.type) }]);
    return true;
  }
  const { files, folders } = pasted;
  if (folders) showSnack(i18n.t('tools.bitsmixer.sheet.pasteFolders', { count: folders }));
  if (files.length)
    void addFiles(
      files.map((file, i) => ({
        file,
        at: { x: at.x, y: at.y + i * DROP_STEP },
        handle: handles.get(file),
      }))
    );
  return true;
}

/** The ends of names that aren't their type's own */
const ENDS: Record<string, string> = { jpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico' };

function pictureName(type: string): string {
  const format = type.slice('image/'.length).toLowerCase();
  return `${i18n.t('tools.bitsmixer.sheet.pastedPicture')}.${ENDS[format] ?? format}`;
}

/** An Input with the text, its line ends as a text field takes them, or with the bytes it says */
async function addText(text: string, hex: Uint8Array | null, place: PastePlace): Promise<void> {
  if (shownReadOnly()) return refuse();
  const bytes = hex ?? new TextEncoder().encode(text.replace(/\r\n?/g, '\n'));
  const mode = hex ? 'hex' : 'text';
  const node: NewNode = { kind: 'input', mode };
  const at = cornerOf(node, place);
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
    if (useSheetStore.getState().loads !== loads) {
      showSnack(i18n.t('tools.bitsmixer.sheet.notAdded', { count: 1 }), { variant: 'warning' });
      return await dropTaken(taken);
    }
    const { id: source, source: value } = taken;
    const fill = (id: string) => {
      const ref = hex ? withLook(value.ref, { ...lookOf(value.ref), mode }) : value.ref;
      useSourceStore.getState().put(source, { ...value, ref });
      useSheetStore.getState().setSource(id, source);
    };
    addSelected([{ node, at, fill }]);
  } catch (error) {
    sayFailed(error);
  }
}
