/**
 * Helper for managing temporary anchor elements for drag-and-drop menus.
 * This ensures anchors remain in DOM while menus are open, preventing position jumps to (0,0).
 */

export interface MenuAnchorOptions {
  /** Client X position (screen coordinates) */
  finalX: number;
  /** Client Y position (screen coordinates) */
  finalY: number;
  /** Unique identifier for this menu type */
  menuType: string;
}

/**
 * Creates a temporary anchor element for positioning a menu at drop coordinates.
 * Automatically cleans up any previous anchor of the same type before creating a new one.
 *
 * @param options - Configuration for the anchor element
 * @returns The created anchor element that should be passed to the menu's showMenu function
 */
export function createMenuAnchor({ finalX, finalY, menuType }: MenuAnchorOptions): HTMLElement {
  // Clean up any previous temporary anchor of this type
  const prevTempAnchor = document.querySelector(`[data-temp-menu-anchor="${menuType}"]`);
  if (prevTempAnchor) {
    document.body.removeChild(prevTempAnchor);
  }

  // Create a temporary anchor element at the drop position for the menu
  const tempAnchor = document.createElement('div');
  tempAnchor.setAttribute('data-temp-menu-anchor', menuType);
  tempAnchor.style.position = 'fixed';
  tempAnchor.style.left = `${finalX}px`;
  tempAnchor.style.top = `${finalY}px`;
  tempAnchor.style.width = '1px';
  tempAnchor.style.height = '1px';
  tempAnchor.style.pointerEvents = 'none'; // Don't interfere with mouse events
  document.body.appendChild(tempAnchor);

  return tempAnchor;
}

/**
 * Manually cleans up a temporary menu anchor by its menu type.
 * Note: Usually not needed as anchors are automatically cleaned up when creating new ones.
 *
 * @param menuType - The menu type identifier used when creating the anchor
 */
export function cleanupMenuAnchor(menuType: string): void {
  const tempAnchor = document.querySelector(`[data-temp-menu-anchor="${menuType}"]`);
  if (tempAnchor) {
    document.body.removeChild(tempAnchor);
  }
}
