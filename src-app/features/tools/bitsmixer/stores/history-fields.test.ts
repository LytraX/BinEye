import '@i18n';
import { historySnapshot } from './history';
import type { ChainsState } from './chains';
import type { HeldSheet, SheetsState } from './sheets-store';
import type { useSheetStore } from './sheet-store';
import type { SourceStoreState } from './source-store';

/**
 * Every data field of each store the document lives in is placed here: in the history's snapshot
 * (`saved`), rebuilt from what is (`derived`), or view and transient state (`view`). The records
 * name every key of their store's state, optional ones included, so a field added to a store fails
 * the type check until it is placed on purpose.
 */
type Placed = 'saved' | 'derived' | 'view';
type DataKeys<T> = {
  [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? never : K;
}[keyof T];

const shownSheet: Record<DataKeys<ReturnType<typeof useSheetStore.getState>>, Placed> = {
  nodes: 'saved',
  edges: 'saved',
  hideSpeedNotes: 'saved',
  chains: 'derived',
  nextId: 'derived',
  viewport: 'view',
  zStack: 'view',
  selected: 'view',
  connectionState: 'view',
  hoveredPortKey: 'view',
  hoveredTwin: 'view',
  spacePressed: 'view',
  loads: 'view',
};

const heldSheet: Record<DataKeys<HeldSheet>, Placed> = {
  nodes: 'saved',
  edges: 'saved',
  hideSpeedNotes: 'saved',
  chains: 'derived',
  nextId: 'derived',
  viewport: 'view',
  zStack: 'view',
  drafts: 'view',
};

const tabs: Record<DataKeys<SheetsState>, Placed> = {
  tabs: 'saved',
  held: 'saved',
  activeId: 'view',
  documentLoad: 'view',
};

const chains: Record<DataKeys<ChainsState>, Placed> = {
  versions: 'saved',
  bases: 'saved',
  unreadable: 'saved',
  edited: 'saved',
  remembered: 'saved',
  superseded: 'saved',
  revision: 'derived',
};

const sources: Record<DataKeys<SourceStoreState>, Placed> = {
  sources: 'saved',
  nextId: 'derived',
};

const saved = (fields: Record<string, Placed>) =>
  Object.keys(fields)
    .filter(key => fields[key] === 'saved')
    .sort();

describe('the fields the document keeps in its stores', () => {
  it('are in the snapshot when they are the document’s', () => {
    const snapshot = historySnapshot();
    expect(Object.keys(snapshot).sort()).toEqual(['chains', 'sheets', 'sources', 'tabs']);
    expect(Object.keys(snapshot.sheets.a ?? Object.values(snapshot.sheets)[0]).sort()).toEqual(
      saved(shownSheet)
    );
    expect(saved(heldSheet)).toEqual(saved(shownSheet));
    expect(Object.keys(snapshot.chains).sort()).toEqual(saved(chains));
    expect(saved(tabs)).toEqual(['held', 'tabs']);
    expect(saved(sources)).toEqual(['sources']);
  });
});
