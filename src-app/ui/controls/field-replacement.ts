const replacing = new WeakSet<HTMLElement>();

/** Move focus to the replacing control without confirming the editor it replaces. */
export function focusForReplacement(button: HTMLElement, field: HTMLElement): void {
  replacing.add(field);
  try {
    button.focus({ preventScroll: true });
  } finally {
    replacing.delete(field);
  }
}

export function isFieldReplacement(field: HTMLElement): boolean {
  return replacing.has(field);
}
