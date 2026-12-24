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
import { baseName } from '@shared/utils/path';
import { isVSCode } from '@utils/system';
import { openFileInto, type PickedFile } from '@/bitsmixer/engine/files';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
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

/** `bodyRef`: an element around the field, which has the focus after Clear */
export function useInputFile(node: InputNode, bodyRef: RefObject<HTMLElement | null>): InputFile {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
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
    refocus.current = true;
  };
  // Clear gives the node a new source, and the field is made afresh: the focus goes into its
  // typing area, ready for the new value, rather than to the page (the button pressed is gone)
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    bodyRef.current?.querySelector<HTMLElement>('[data-bm-input-field] textarea')?.focus();
  }, [node.source, bodyRef]);

  // Stable for the memoised field, reading this render's state
  const actions = useRef({ load, chooseFile, clear });
  actions.current = { load, chooseFile, clear };
  const onLoad = useCallback(() => void actions.current.chooseFile(), []);
  const onClear = useCallback(() => actions.current.clear(), []);
  const loadPicked = useCallback((picked: PickedFile) => void actions.current.load(picked), []);

  return {
    fieldKey: `${adoptedSources.get(node.source) ?? node.source}:${loads}`,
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
