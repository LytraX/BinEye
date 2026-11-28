/**
 * The rule for when a released connection drag opens the tool's drop-to-add popover
 * (task 160 fix 1): it is for new wires only. A wire picked up from a connected input and let go
 * on empty canvas is a disconnect, as it was before the popover existed — the canvas sends that
 * release to the ordinary connection drop instead, and the tool never sees a popover request.
 */
import { dropToAddRelease } from './drop-to-add';

/** A release on empty canvas, clear of every port and node, after a real drag */
const CLEAR = { enabled: true, pickedUp: false, hovered: false, movedClear: true, overNode: false };

describe('dropToAddRelease (task 160 fix 1)', () => {
  it('opens for a new wire drawn from an output and let go on empty canvas', () => {
    expect(dropToAddRelease(CLEAR)).toBe(true);
  });

  it('opens as well for a drag pulled from an empty input — the canvas hands it with nothing picked up', () => {
    // An empty input's drag has no `pickedUp` (nothing was on the port), so it stands here as
    // the new wire it is; a connected input's does, and falls by the rule below
    expect(dropToAddRelease(CLEAR)).toBe(true);
  });

  it('never opens for a picked-up wire: that release disconnects instead', () => {
    expect(dropToAddRelease({ ...CLEAR, pickedUp: true })).toBe(false);
  });

  it('stays closed unless the release is truly on empty canvas, after a real move', () => {
    expect(dropToAddRelease({ ...CLEAR, hovered: true })).toBe(false); // on a port: a connect
    expect(dropToAddRelease({ ...CLEAR, overNode: true })).toBe(false); // on a node: the tool's own drop
    expect(dropToAddRelease({ ...CLEAR, movedClear: false })).toBe(false); // barely moved: no drop
    expect(dropToAddRelease({ ...CLEAR, enabled: false })).toBe(false); // the tool has no popover
  });
});
