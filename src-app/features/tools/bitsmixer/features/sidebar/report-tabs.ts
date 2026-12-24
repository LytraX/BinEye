/** BitsMixer's sidebar tabs: a Report's tab has a mode of its own (Edit, Split or Preview) */
import {
  SidebarTabs,
  type LayoutBackend,
  type PinsBackend,
} from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { REPORT_MODES } from '@shared/tools/bitsmixer/links/save-bindings';
import type { ReportMode } from '@shared/tools/bitsmixer/projection/sheet';

export class ReportTabs extends SidebarTabs<ReportMode> {
  constructor(pins: PinsBackend, layout?: LayoutBackend) {
    super(pins, REPORT_MODES, layout);
  }
}
