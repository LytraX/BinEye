/** The graph's own padding on both sides, as in drawing.module.scss */
const SIDE_PADDING = 44;
/** How much smaller a graph is drawn to show all of it; one that needs less scrolls at full size */
const LEAST_SCALE = 0.85;

/** `room`: the width of the frame, 0 until it is measured */
export function drawingScale(room: number, width: number): number {
  const scale = room ? Math.min(1, room / (width + SIDE_PADDING)) : 1;
  return scale < LEAST_SCALE ? 1 : scale;
}
