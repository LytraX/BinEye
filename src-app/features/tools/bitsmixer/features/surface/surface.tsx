/**
 * BitsMixer's surface (docs/en/architecture/bitsmixer/UI.md): the document's toolbar, the sheet
 * tabs, and under them the picker, the sheet shown and the monitor sidebar; the library's place, a
 * dialog over them.
 */
import { DocBar } from '@/bitsmixer/features/document/doc-bar';
import { Picker } from '@/bitsmixer/features/picker/picker';
import { LibraryPlace } from '@/bitsmixer/features/library/library-place';
import { BitsMixerSheet } from '@/bitsmixer/features/sheets/bitsmixer-sheet/bitsmixer-sheet';
import { MonitorSidebar } from '@/bitsmixer/features/sidebar/monitor-sidebar';
import { SidebarWindowHost } from '@/bitsmixer/features/sidebar/sidebar-window-view';
import { SheetStrip } from './sheet-strip';
import styles from './surface.module.scss';

export function Surface() {
  return (
    <div className={styles.column}>
      <DocBar />
      <SheetStrip />
      <div className={styles.root}>
        <Picker />
        <BitsMixerSheet />
        <MonitorSidebar />
      </div>
      <LibraryPlace />
      <SidebarWindowHost />
    </div>
  );
}
