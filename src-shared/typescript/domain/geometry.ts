export interface Point {
  x: number;
  y: number;
}

/** A place on whole pixels: WebKit blurs the text of what lies between two */
export const wholePlace = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) });

export const samePlace = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Where something at `was` goes, on whole pixels; one that stays keeps the place it was saved with */
export const movedTo = (was: Point, to: Point): Point =>
  samePlace(was, to) ? { x: was.x, y: was.y } : wholePlace(to);
