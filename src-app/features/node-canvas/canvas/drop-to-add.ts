/**
 * When a released connection drag opens the tool's drop-to-add popover (task 160 fix 1), stated
 * apart so the rule can be read and tested apart. The popover is for *new* wires only: a drag
 * drawn from an output, or pulled from an input that has nothing on it. A wire *picked up* from a
 * connected input and released on empty canvas is not a new wire — it disconnects, exactly as it
 * did before the popover existed, and the canvas routes that release to the tool's ordinary
 * connection drop (`to: null` with the `pickedUp` port).
 */
export function dropToAddRelease(opts: {
  /** The tool passed an `onDropOnEmpty` at all */
  enabled: boolean;
  /** The drag picked a standing wire up off its input */
  pickedUp: boolean;
  /** A port stood under the release (the drop is a connect, not an add) */
  hovered: boolean;
  /** The pointer truly moved (a press-and-release on a port stays a press on that port) */
  movedClear: boolean;
  /** A node (or its near reach) stood under the release */
  overNode: boolean;
}): boolean {
  return opts.enabled && !opts.pickedUp && !opts.hovered && opts.movedClear && !opts.overNode;
}
