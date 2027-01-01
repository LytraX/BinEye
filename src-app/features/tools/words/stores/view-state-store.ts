/**
 * View state, keyed by sheet id: the part of the session (`view`) that isn't the document. The
 * active sheet, the document file, the unsaved flag, and per number sheet the focused word,
 * scroll positions and flags. Calculator UI state (connection drag, hover, menus, z-order) isn't
 * persisted and stays in the calculator store.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md, docs/en/architecture/formats/SESSION_V2.md.
 */
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import {
  defaultSheetView,
  FocusedBlockV2,
  SessionViewV2,
  SheetViewV2,
} from '@shared/format/session';
import { SheetId } from '@shared/tools/words/domain/sheet';

/** The document file shown in the toolbar; `path` only where the host has file paths */
export interface DocumentFile {
  name: string;
  path?: string;
  /** Chrome and Edge: what Save writes to. Not in the session, so a reload ends it */
  handle?: FileSystemFileHandle;
  /** What the file was when it was read or last written (file-mark.ts) */
  mark?: string;
}

/** What the session persists as `view` */
export interface ViewState {
  activeSheetId: SheetId | null;
  file: DocumentFile | null;
  isUnsaved: boolean;
  /** It has no file yet: New made it, or it came from an example */
  isNew: boolean;
  /** Number sheets only */
  sheets: Record<SheetId, SheetViewV2>;
}

interface ViewStateActions {
  /** Replace the whole view state */
  load: (view: SessionViewV2) => void;
  reset: () => void;
  setActiveSheet: (id: SheetId | null) => void;
  /** The document's file; `isNew` when it's only a name, for a document that has none yet */
  setFile: (file: DocumentFile | null, isNew?: boolean) => void;
  setUnsaved: (isUnsaved: boolean) => void;
  /** Set a number sheet's view state (all of it) */
  setSheetView: (id: SheetId, view: SheetViewV2) => void;
  removeSheetView: (id: SheetId) => void;
  setFocusedBlock: (id: SheetId, focusedBlock: FocusedBlockV2 | null) => void;
  setVerticalScroll: (id: SheetId, vertical: number | null) => void;
  /** Set the horizontal scroll of block rows (`"<blockType>:<bits>"` keys) */
  setBlocksScroll: (id: SheetId, keys: readonly string[], position: number | null) => void;
  setFlags: (id: SheetId, flags: readonly string[]) => void;
}

export type ViewStateStore = ViewState & ViewStateActions;

const initialViewState = (): ViewState => ({
  activeSheetId: null,
  file: null,
  isUnsaved: false,
  isNew: false,
  sheets: {},
});

const DEFAULT_SHEET_VIEW: SheetViewV2 = defaultSheetView();

/** A number sheet's view state, or the defaults when it has none */
export function selectSheetView(state: ViewState, id: SheetId): SheetViewV2 {
  return state.sheets[id] ?? DEFAULT_SHEET_VIEW;
}

/** A document nobody changed since New or an example made it: no work to ask about or come back to */
export function isUntouched({
  isNew,
  isUnsaved,
}: {
  isNew?: boolean;
  isUnsaved: boolean;
}): boolean {
  return isNew === true && !isUnsaved;
}

/** Only these fields of a file (the file system's may carry more) */
function copyFile(file: DocumentFile | null): DocumentFile | null {
  if (!file) return null;
  const { name, path, handle, mark } = file;
  return {
    name,
    ...(path !== undefined ? { path } : {}),
    ...(handle ? { handle } : {}),
    ...(mark ? { mark } : {}),
  };
}

function copySheetView({ focusedBlock, scroll, flags }: SheetViewV2): SheetViewV2 {
  return {
    focusedBlock: focusedBlock ? { ...focusedBlock } : null,
    scroll: { blocks: { ...scroll.blocks }, vertical: scroll.vertical },
    flags: [...flags],
  };
}

export const useViewStateStore = create<ViewStateStore>()(
  immer((set, get) => {
    /** Change a number sheet's view state, creating its entry from the defaults */
    const updateSheetView = (id: SheetId, update: (view: SheetViewV2) => void) =>
      set(state => {
        state.sheets[id] ??= defaultSheetView();
        update(state.sheets[id]);
      });

    return {
      ...initialViewState(),

      load(view) {
        set({
          activeSheetId: view.activeSheetId,
          file: copyFile(view.file),
          isUnsaved: view.isUnsaved,
          isNew: view.isNew ?? false,
          sheets: Object.fromEntries(
            Object.entries(view.sheets).map(([id, sheetView]) => [id, copySheetView(sheetView)])
          ),
        });
      },

      reset() {
        set(initialViewState());
      },

      setActiveSheet(activeSheetId) {
        if (get().activeSheetId !== activeSheetId) set({ activeSheetId });
      },

      setFile(file, isNew = false) {
        set({ file: copyFile(file), isNew });
      },

      setUnsaved(isUnsaved) {
        if (get().isUnsaved !== isUnsaved) set({ isUnsaved });
      },

      setSheetView(id, view) {
        set(state => {
          state.sheets[id] = copySheetView(view);
        });
      },

      removeSheetView(id) {
        if (id in get().sheets) {
          set(state => {
            delete state.sheets[id];
          });
        }
      },

      setFocusedBlock(id, focusedBlock) {
        const current = selectSheetView(get(), id).focusedBlock;
        if (
          current === focusedBlock ||
          (current &&
            focusedBlock &&
            current.type === focusedBlock.type &&
            current.bits === focusedBlock.bits &&
            current.index === focusedBlock.index)
        ) {
          return;
        }
        updateSheetView(id, view => {
          view.focusedBlock = focusedBlock ? { ...focusedBlock } : null;
        });
      },

      setVerticalScroll(id, vertical) {
        if (selectSheetView(get(), id).scroll.vertical === vertical) return;
        updateSheetView(id, view => {
          view.scroll.vertical = vertical;
        });
      },

      setBlocksScroll(id, keys, position) {
        const { blocks } = selectSheetView(get(), id).scroll;
        if (keys.every(key => key in blocks && blocks[key] === position)) return;
        updateSheetView(id, view => {
          for (const key of keys) {
            view.scroll.blocks[key] = position;
          }
        });
      },

      setFlags(id, flags) {
        const current = selectSheetView(get(), id).flags;
        if (current.length === flags.length && current.every((f, i) => f === flags[i])) return;
        updateSheetView(id, view => {
          view.flags = [...flags];
        });
      },
    };
  })
);
