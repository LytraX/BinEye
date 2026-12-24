/** Which pane of the sidebar's window each pinned monitor of a document's sheet is in, on this device */
import { createPanePlacesStore } from '@features/node-canvas/monitor-sidebar/pane-places';

export const usePanePlaces = createPanePlacesStore('tool-bitsmixer-panes');

/** A sheet's key there. A document's id has no space */
export const placesKey = (doc: string, sheet: string) => `${doc} ${sheet}`;
