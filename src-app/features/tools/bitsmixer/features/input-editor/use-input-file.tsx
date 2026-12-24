/** An Input's Load file… and Clear, for its field in the node and in the sidebar */
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { DesktopBindings } from '@shared/host/bindings';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import type { InputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isTextAreaElement } from '@ui/owner-window';
import { baseName } from '@shared/utils/path';
import { isVSCode } from '@utils/system';
import { openFileInto, type PickedFile } from '@/bitsmixer/engine/files';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { keepEditorFocus, type EditorPlace } from './editor-place';
import type { InputFieldProps } from './input-field';
import { adoptedSources } from './use-input-bytes';

async function pickDesktopFile(): Promise<PickedFile | null> {
  const host = globalThis as Partial<DesktopBindings>;
  if (!host.showOpenDialog) return null;
  const r = await host.showOpenDialog('All Files', '*.*');
  if (!r.success || !r.path) return null;
  return { source: r.path, name: baseName(r.path) };
}

export interface InputFile {
  /**
   * The field's key: afresh (caret, selection, insert, its line) for another source or another
   * sheet, as a document's node ids are reused and React would keep the old node's field. A source
   * taken by typing into a missing one keeps the field
   */
  fieldKey: string;
  field: Pick<InputFieldProps, 'nodeId' | 'sourceId' | 'from' | 'loaded' | 'onLoad' | 'onClear'>;
  load: (picked: PickedFile) => void;
  /** Why the last file couldn't be loaded */
  failure: string | null;
  /** Drawn beside the field: the browser's file dialog opens from it */
  fileInput: ReactNode;
}

/** `bodyRef`: an element around the field, in `place` */
export function useInputFile(
  node: InputNode,
  bodyRef: RefObject<HTMLElement | null>,
  place: EditorPlace | 'node'
): InputFile {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const src = useSourceStore(s => s.sources[node.source]);
  const loads = useSheetStore(s => s.loads);
  const name = (src?.ref as { name?: string | null } | undefined)?.name ?? null;
  const loaded = (src?.ref as { mode?: string } | undefined)?.mode === 'embedded' || name !== null;

  const load = async (picked: PickedFile) => {
    setFailure(null);
    setFailure(await openFileInto(node.id, picked));
  };
  const chooseFile = async () => {
    if (hasDesktopHost(globalThis)) {
      const picked = await pickDesktopFile();
      if (picked) await load(picked);
    } else if (isVSCode) {
      try {
        const picked = await pickVscodeFile(t('tools.bitsmixer.nodes.input.load'));
        if (picked) await load(picked);
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      }
    } else {
      fileRef.current?.click();
    }
  };
  const clear = () => {
    const sources = useSourceStore.getState();
    const id = sources.newId();
    sources.put(id, {
      ref: inlineRef(id, new Uint8Array(0), lookOf(src?.ref)),
      state: 'ready',
      value: { hex: '' },
      size: 0,
    });
    useSheetStore.getState().setSource(node.id, id);
    cleared.current = true;
  };
  // Clear, a loaded file and an undo of either give the node another source, and the field is made
  // afresh: the focus goes into its typing area, not to the page with what had it (the text, the
  // button pressed). A button pressed has no focus in every browser, so Clear says it
  const value = adoptedSources.get(node.source) ?? node.source;
  const cleared = useRef(false);
  const shown = useRef({ value, loads });
  const isAfresh = shown.current.value !== value && shown.current.loads === loads;
  const body = isAfresh ? bodyRef.current : null;
  const focused = body?.ownerDocument.activeElement ?? null;
  const hadFocus = !!body?.querySelector('[data-bm-input-field]')?.contains(focused);
  const typing = hadFocus && isTextAreaElement(focused);
  useLayoutEffect(() => {
    shown.current = { value, loads };
    if (hadFocus || cleared.current) keepEditorFocus(node.id, place, loaded ? 'start' : 'end');
    cleared.current = false;
    // The undo selects the node it changed, and the user is typing in it
    const sheet = useSheetStore.getState();
    if (typing && sheet.selected.length === 1 && sheet.selected[0] === node.id)
      sheet.clearSelection();
    // hadFocus, typing and loaded are the render's that brought the value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, loads]);

  // Stable for the memoised field, reading this render's state
  const actions = useRef({ load, chooseFile, clear });
  actions.current = { load, chooseFile, clear };
  const onLoad = useCallback(() => void actions.current.chooseFile(), []);
  const onClear = useCallback(() => actions.current.clear(), []);
  const loadPicked = useCallback((picked: PickedFile) => void actions.current.load(picked), []);

  return {
    fieldKey: `${value}:${loads}`,
    field: {
      nodeId: node.id,
      sourceId: node.source,
      from: loaded ? name : null,
      loaded,
      onLoad,
      onClear,
    },
    load: loadPicked,
    failure,
    fileInput: (
      <input
        ref={fileRef}
        type="file"
        hidden
        data-bm-input-file={node.id}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) loadPicked({ source: file, name: file.name });
        }}
      />
    ),
  };
}
