/** A parameter action can replace a draft in its own row or one of its companion rows. */
export function actionReplacesField(
  action: EventTarget | null,
  field: EventTarget | null
): boolean {
  if (!(action instanceof Element) || !(field instanceof Element)) return false;
  const button = action.closest<HTMLButtonElement>('[data-bm-action-fields]');
  const row = field.closest<HTMLElement>('[data-bm-param]');
  if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true' || !row)
    return false;
  const node = button.closest('[data-node-canvas-node]');
  return (
    node !== null &&
    node === row.closest('[data-node-canvas-node]') &&
    (button.dataset.bmActionFields ?? '').split(' ').includes(row.dataset.bmParam ?? '')
  );
}
