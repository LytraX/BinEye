/**
 * Subset of CanvasRenderingContext2D used by our drawing functions.
 * Both native CanvasRenderingContext2D and SvgContext2D satisfy this type.
 * On-screen rendering passes the native ctx directly (zero overhead).
 * Export rendering passes SvgContext2D.
 */
export type DrawingContext = Pick<
  CanvasRenderingContext2D,
  // Drawing commands
  | 'clearRect'
  | 'fillRect'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'quadraticCurveTo'
  | 'closePath'
  | 'roundRect'
  | 'rect'
  | 'arc'
  | 'fill'
  | 'stroke'
  | 'clip'
  | 'strokeRect'
  | 'drawImage'
  | 'fillText'
  | 'measureText'
  // State management
  | 'save'
  | 'restore'
  | 'translate'
  | 'rotate'
  | 'scale'
  | 'setTransform'
  // Style properties
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'imageSmoothingEnabled'
  | 'imageSmoothingQuality'
>;
