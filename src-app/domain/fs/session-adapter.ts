/**
 * TEMPORARY BRIDGE between session format v2 and the sheets store state, removed with the
 * document adapter in R3/R5. The document part goes through `document-adapter.ts`; this adds the
 * view state: per number sheet `focusedBlock`, `scrollMap` and `flagOptions`, and the active
 * sheet, document file and unsaved flag.
 */
import {
  BitIntResolution,
  BlockFocus,
  FlagOption,
  FlagOptions,
} from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { defaultSheetView, SessionV2, SheetViewV2 } from '@shared/format/session';
import { BitsSheet } from '@data-access/bitssheet';
import { ScrollMap } from '@data-access/scrollmap';
import { WordsSheet } from '@data-access/types';
import { documentFromSheets, sheetFromDocument } from './document-adapter';

export interface DocumentFile {
  name: string;
  path?: string;
}

/** What the sheets store persists */
export interface SessionState {
  sheets: Map<SheetId, WordsSheet>;
  activeSheetKey: SheetId | null;
  documentFile?: DocumentFile;
  isUnsaved?: boolean;
}

const FLAGS: readonly string[] = Object.values(FlagOptions);

/** Set a number sheet's view state */
export function applySheetView(sheet: BitsSheet, view: SheetViewV2): void {
  const { focusedBlock: focus, scroll, flags } = view;
  sheet.focusedBlock = focus
    ? [focus.type, focus.bits as BitIntResolution, focus.index]
    : [null, null, null];
  sheet.scrollMap = new ScrollMap(new Map(Object.entries(scroll.blocks)), scroll.vertical);
  sheet.flagOptions = flags.filter((flag): flag is FlagOption => FLAGS.includes(flag));
}

/** Copy a number sheet's view state to another sheet (the same sheet loaded again) */
export function copySheetView(from: BitsSheet, to: BitsSheet): void {
  applySheetView(to, sheetView(from));
}

function focusedBlock([type, bits, index]: BlockFocus): SheetViewV2['focusedBlock'] {
  return type !== null && bits !== null && index !== null ? { type, bits, index } : null;
}

function sheetView(sheet: BitsSheet): SheetViewV2 {
  return {
    focusedBlock: focusedBlock(sheet.focusedBlock),
    scroll: {
      blocks: Object.fromEntries(sheet.scrollMap.blocks.getMap()),
      vertical: sheet.scrollMap.vertical,
    },
    flags: [...sheet.flagOptions],
  };
}

/** The store state from a session; number sheets without view state get the defaults */
export function stateFromSession(session: SessionV2): SessionState {
  const { view } = session;
  const sheets = new Map<SheetId, WordsSheet>();

  for (const sheetData of session.document.sheets) {
    const sheet = sheetFromDocument(sheetData);
    if (sheet.isNumberSheet()) {
      applySheetView(sheet, view.sheets[sheet.id] ?? defaultSheetView());
    }
    sheets.set(sheet.id, sheet);
  }

  return {
    sheets,
    activeSheetKey: view.activeSheetId,
    documentFile: view.file
      ? { name: view.file.name, ...(view.file.path !== undefined ? { path: view.file.path } : {}) }
      : undefined,
    isUnsaved: view.isUnsaved,
  };
}

/** A session from the store state */
export function sessionFromState(state: SessionState): SessionV2 {
  const { sheets, activeSheetKey, documentFile } = state;

  return {
    document: documentFromSheets(sheets.values()),
    view: {
      activeSheetId: activeSheetKey ?? null,
      file: documentFile
        ? {
            name: documentFile.name,
            ...(documentFile.path !== undefined ? { path: documentFile.path } : {}),
          }
        : null,
      isUnsaved: state.isUnsaved ?? false,
      sheets: Object.fromEntries(
        Array.from(sheets.values()).flatMap(sheet =>
          sheet.isNumberSheet() ? [[sheet.id, sheetView(sheet)]] : []
        )
      ),
    },
  };
}
