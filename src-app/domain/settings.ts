import type { MonitorSidebarSettings } from '@features/node-canvas/monitor-sidebar/monitor-sidebar-settings';
import type { OpsSidebarSettings } from '@features/node-canvas/picker/ops-sidebar-settings';

export interface WordsSettings {
  sheets: {
    calculator: {
      dragLock: boolean;
      /** The Export menu's PNG scale (1–4); 2 when an older stored value has none */
      exportPngScale: number;
      /**
       * The operations sidebar beside the sheet. A group's key is its `PaletteGroup`; an entry's its
       * node kind and operation (`number.link`, `operation.add`)
       */
      picker: OpsSidebarSettings;
      /** The monitor sidebar after the sheet */
      sidebar: MonitorSidebarSettings;
    };
  };
}
