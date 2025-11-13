export { MenuTheme } from './menu-theme';
import { ContextMenu as ContextMenuComponent } from './context-menu';
import { AppMenu as AppMenuComponent } from './app-menu';
import { MenuItem } from './menu-item';
import { MenuDivider } from './menu-divider';
import { MenuSurface } from './menu-surface';

export const AppMenu = Object.assign(AppMenuComponent, {
  Item: MenuItem,
  Divider: MenuDivider,
  Surface: MenuSurface,
});

export const ContextMenu = Object.assign(ContextMenuComponent, {
  Item: MenuItem,
  Divider: MenuDivider,
  Surface: MenuSurface,
});
