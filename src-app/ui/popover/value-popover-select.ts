import type { Modifier } from '@popperjs/core';
import { layers } from '@ui/layers';
import { isElement } from '@ui/owner-window';

export const valuePopoverListbox: Modifier<'valuePopoverListbox', Record<string, never>> = {
  name: 'valuePopoverListbox',
  enabled: true,
  phase: 'beforeWrite',
  fn({ state }) {
    const anchor = state.elements.reference;
    if (!isElement(anchor) || !anchor.closest('[data-value-popover]')) return;
    // The listbox is portalled outside the popover that owns its select button.
    state.styles.popper.zIndex = String(layers.valuePopoverListbox);
    state.attributes.popper['data-value-popover-listbox'] = '';
  },
};
