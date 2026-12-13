/** A new wire released clear of ports and nodes can open the picker after a drag. */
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
  /** The release is over the canvas, not over what is beside or on top of it */
  overCanvas: boolean;
}): boolean {
  return (
    opts.enabled &&
    !opts.pickedUp &&
    !opts.hovered &&
    opts.movedClear &&
    !opts.overNode &&
    opts.overCanvas
  );
}
