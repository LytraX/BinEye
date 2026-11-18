/**
 * Export scene → SVG text. Pure (no DOM, no globals) and deterministic: numbers rounded to 2
 * decimals, attributes in a fixed order, primitives in scene (DOM) order, ids numbered per export
 * in order of first use. See docs/en/architecture/sheets/calculator/EXPORT.md#3-render.
 */
import type {
  BoxImage,
  BoxPrimitive,
  CanvasPrimitive,
  ExportScene,
  IconPrimitive,
  ImagePrimitive,
  Paint,
  SceneLine,
  ScenePrimitive,
  ShadowPrimitive,
  SideBorders,
  TextPrimitive,
} from './scene';
import { exportBounds, watermarkMarkup, watermarkPlacement } from './watermark';

export interface RenderSvgOptions {
  /** `@font-face` rules for `<defs><style>` (`fonts.ts`); empty for none */
  fonts: string;
  /**
   * The BinEye watermark in the bottom-left corner (`watermark.ts`), on by default: no caller
   * in the app turns it off, `false` exists only for the golden SVG tests.
   */
  watermark?: boolean;
}

/** A number rounded to 2 decimals, without `-0` */
export function num(n: number): string {
  const v = Math.round(n * 100) / 100;
  return Object.is(v, -0) ? '0' : String(v);
}

/** Escape text for an attribute value or element content */
export function escapeXml(s: string): string {
  return (
    s
      // Characters XML 1.0 doesn't allow
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}

/** Path data with every number rounded */
export function roundPathData(d: string): string {
  return d.replace(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi, m => num(Number(m)));
}

/** `fill`/`stroke` attributes of a paint; the opacity only when below 1 */
function paintAttrs(name: 'fill' | 'stroke', paint: Paint | null): string {
  if (!paint) return ` ${name}="none"`;
  const opacity = paint.opacity < 1 ? ` ${name}-opacity="${num(paint.opacity)}"` : '';
  return ` ${name}="${paint.color}"${opacity}`;
}

/** An `opacity` attribute below 1 */
function opacityAttr(opacity: number | undefined): string {
  return opacity !== undefined && opacity < 1 ? ` opacity="${num(opacity)}"` : '';
}

/**
 * Corner radii scaled down as CSS does when adjacent corners overlap
 * (css-backgrounds, "corner overlap")
 */
export function fitRadii(
  radius: readonly [number, number, number, number],
  width: number,
  height: number
): [number, number, number, number] {
  const [tl, tr, br, bl] = radius.map(r => Math.max(0, r));
  const f = Math.min(
    1,
    tl + tr > 0 ? width / (tl + tr) : 1,
    bl + br > 0 ? width / (bl + br) : 1,
    tl + bl > 0 ? height / (tl + bl) : 1,
    tr + br > 0 ? height / (tr + br) : 1
  );
  return [tl * f, tr * f, br * f, bl * f];
}

/** A corner's horizontal and vertical radius */
type Corner = [number, number];

const circular = (radii: readonly number[]) => radii.map(r => [r, r] as Corner);

/** A rectangle with per-corner (elliptical) radii as path data: top-left, top-right, … */
function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  [tl, tr, br, bl]: Corner[]
): string {
  const arc = ([rx, ry]: Corner, ex: number, ey: number) =>
    rx > 0 && ry > 0 ? ` A${num(rx)} ${num(ry)} 0 0 1 ${num(ex)} ${num(ey)}` : '';
  return (
    `M${num(x + tl[0])} ${num(y)}` +
    ` H${num(x + w - tr[0])}` +
    arc(tr, x + w, y + tr[1]) +
    ` V${num(y + h - br[1])}` +
    arc(br, x + w - br[0], y + h) +
    ` H${num(x + bl[0])}` +
    arc(bl, x, y + h - bl[1]) +
    ` V${num(y + tl[1])}` +
    arc(tl, x + tl[0], y) +
    ' Z'
  );
}

/** A rect with circular radii: `<rect>` when the corners are equal, else a `<path>` */
function shape(x: number, y: number, w: number, h: number, radii: number[], paint: string): string {
  const [tl, tr, br, bl] = radii;
  if (tl === tr && tr === br && br === bl) {
    const rx = tl > 0 ? ` rx="${num(tl)}"` : '';
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${rx}${paint}/>`;
  }
  return `<path d="${roundedRectPath(x, y, w, h, circular(radii))}"${paint}/>`;
}

/** The `<defs>` of one export: ids `g1`, `g2`, … in order of first use, shared defs reused */
class Defs {
  readonly items: string[] = [];
  private readonly shared = new Map<string, string>();

  private add(markup: (id: string) => string): string {
    const id = `g${this.items.length + 1}`;
    this.items.push(markup(id));
    return id;
  }

  /** A def that is the same for every user (the shadow filter, the checkerboard) */
  private addShared(key: string, markup: (id: string) => string): string {
    let id = this.shared.get(key);
    if (!id) {
      id = this.add(markup);
      this.shared.set(key, id);
    }
    return id;
  }

  /** A box's background image, with its own id for a gradient and a shared one for a pattern */
  image(image: BoxImage): string {
    if (image.type === 'checkerboard') {
      const { size, colors } = image;
      const half = num(size / 2);
      return this.addShared(
        `checkerboard ${size} ${colors.join(' ')}`,
        id =>
          `<pattern id="${id}" width="${num(size)}" height="${num(size)}" patternUnits="userSpaceOnUse">` +
          `<rect width="${num(size)}" height="${num(size)}" fill="${colors[0]}"/>` +
          `<rect x="${half}" width="${half}" height="${half}" fill="${colors[1]}"/>` +
          `<rect y="${half}" width="${half}" height="${half}" fill="${colors[1]}"/>` +
          '</pattern>'
      );
    }
    const stops = image.stops
      .map(
        stop =>
          `<stop offset="${num(stop.offset)}" stop-color="${stop.color}"` +
          (stop.opacity < 1 ? ` stop-opacity="${num(stop.opacity)}"` : '') +
          '/>'
      )
      .join('');
    return this.add(
      id =>
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse"` +
        ` x1="${num(image.x1)}" y1="${num(image.y1)}" x2="${num(image.x2)}" y2="${num(image.y2)}">` +
        `${stops}</linearGradient>`
    );
  }

  /** The blur of a shadow, shared by every shadow of the same blur */
  blur(blur: number): string {
    return this.addShared(
      `blur ${num(blur)}`,
      id =>
        `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">` +
        `<feGaussianBlur stdDeviation="${num(blur / 2)}"/></filter>`
    );
  }
}

/**
 * Borders that differ per side. Of one colour: the ring between the outer shape and the inner one
 * (inset by each side's width, corners rounded as CSS does: the outer radius minus the adjacent
 * widths). Of several colours: a mitred quadrilateral per side, corners not rounded.
 */
function renderSides(box: BoxPrimitive, sides: SideBorders, outer: number[]): string[] {
  const { x, y, width: w, height: h } = box.rect;
  const [t, r, b, l] = sides.widths;
  const shown = sides.paints.filter((paint, i) => paint && sides.widths[i] > 0) as Paint[];
  if (shown.length === 0) return [];

  const same = shown.every(p => p.color === shown[0].color && p.opacity === shown[0].opacity);
  if (same) {
    const iw = w - l - r;
    const ih = h - t - b;
    const [otl, otr, obr, obl] = outer;
    let d = roundedRectPath(x, y, w, h, circular(outer));
    if (iw > 0 && ih > 0) {
      const inner: Corner[] = [
        [Math.max(0, otl - l), Math.max(0, otl - t)],
        [Math.max(0, otr - r), Math.max(0, otr - t)],
        [Math.max(0, obr - r), Math.max(0, obr - b)],
        [Math.max(0, obl - l), Math.max(0, obl - b)],
      ];
      d += ' ' + roundedRectPath(x + l, y + t, iw, ih, inner);
    }
    return [`<path d="${d}" fill-rule="evenodd"${paintAttrs('fill', shown[0])}/>`];
  }

  const ix = x + l;
  const iy = y + t;
  const ix2 = x + w - r;
  const iy2 = y + h - b;
  const quads: [number, number][][] = [
    [
      [x, y],
      [x + w, y],
      [ix2, iy],
      [ix, iy],
    ],
    [
      [x + w, y],
      [x + w, y + h],
      [ix2, iy2],
      [ix2, iy],
    ],
    [
      [x + w, y + h],
      [x, y + h],
      [ix, iy2],
      [ix2, iy2],
    ],
    [
      [x, y + h],
      [x, y],
      [ix, iy],
      [ix, iy2],
    ],
  ];
  return quads.flatMap((quad, i) => {
    const paint = sides.paints[i];
    if (!paint || sides.widths[i] <= 0) return [];
    const d = quad.map(([px, py], j) => `${j ? 'L' : 'M'}${num(px)} ${num(py)}`).join(' ');
    return [`<path d="${d} Z"${paintAttrs('fill', paint)}/>`];
  });
}

/** Wraps parts in a group for a rotation and an opacity (a single part takes them itself) */
function group(parts: string[], attrs: string): string | null {
  if (parts.length === 0) return null;
  if (!attrs) return parts.join('\n');
  if (parts.length === 1 && !parts[0].startsWith('<g')) {
    return parts[0].replace(/\/?>/, m => `${attrs}${m}`);
  }
  return `<g${attrs}>\n${parts.join('\n')}\n</g>`;
}

function renderBox(box: BoxPrimitive, defs: Defs): string | null {
  const { rect, radius, fill, border, image, sides } = box;
  if (!fill && !border && !image && !sides) return null;
  const outer = fitRadii(radius, rect.width, rect.height);
  const parts: string[] = [];

  // The background colour and image, under the border
  const { x, y, width: w, height: h } = rect;
  if (image || sides) {
    if (fill) parts.push(shape(x, y, w, h, outer, paintAttrs('fill', fill)));
    if (image?.type === 'checkerboard') {
      // The pattern tiles from the box's corner, as the background does
      parts.push(
        `<g transform="translate(${num(x)} ${num(y)})">` +
          shape(0, 0, w, h, outer, ` fill="url(#${defs.image(image)})"`) +
          '</g>'
      );
    } else if (image) {
      parts.push(shape(x, y, w, h, outer, ` fill="url(#${defs.image(image)})"`));
    }
  }

  if (sides) {
    parts.push(...renderSides(box, sides, outer));
  } else if (border || !image) {
    // The stroke is centred on its path: inset by half the border so it stays inside the box
    const bw = border?.width ?? 0;
    const inset = bw / 2;
    const iw = w - bw;
    const ih = h - bw;
    if (iw > 0 && ih > 0) {
      const radii = outer.map(r => Math.max(0, r - inset));
      const paint =
        paintAttrs('fill', image ? null : fill) +
        (border ? `${paintAttrs('stroke', border.paint)} stroke-width="${num(bw)}"` : '');
      parts.push(shape(x + inset, y + inset, iw, ih, radii, paint));
    }
  }

  const rotate = box.rotate
    ? ` transform="rotate(${num(box.rotate)} ${num(x + w / 2)} ${num(y + h / 2)})"`
    : '';
  return group(parts, rotate + opacityAttr(box.opacity));
}

function renderShadow(shadow: ShadowPrimitive, defs: Defs): string | null {
  const { rect, radius, offsetX, offsetY, blur, spread, paint } = shadow;
  const w = rect.width + 2 * spread;
  const h = rect.height + 2 * spread;
  if (w <= 0 || h <= 0) return null;
  const radii = fitRadii(radius, rect.width, rect.height).map(r => Math.max(0, r + spread));
  const filter = blur > 0 ? ` filter="url(#${defs.blur(blur)})"` : '';
  return shape(
    rect.x + offsetX - spread,
    rect.y + offsetY - spread,
    w,
    h,
    radii,
    paintAttrs('fill', paint) + filter + opacityAttr(shadow.opacity)
  );
}

function renderText(primitive: TextPrimitive): string {
  const { x, y, anchor, text, font, fill, letterSpacing } = primitive;
  // Double quotes in the family stack would end the attribute
  const family = font.family.replace(/"/g, "'");
  return (
    `<text x="${num(x)}" y="${num(y)}"` +
    (anchor !== 'start' ? ` text-anchor="${anchor}"` : '') +
    ` font-family="${escapeXml(family)}" font-size="${num(font.size)}" font-weight="${font.weight}"` +
    (font.style !== 'normal' ? ` font-style="${font.style}"` : '') +
    (letterSpacing !== 0 ? ` letter-spacing="${num(letterSpacing)}"` : '') +
    paintAttrs('fill', fill) +
    opacityAttr(primitive.opacity) +
    ` xml:space="preserve">${escapeXml(text)}</text>`
  );
}

function renderIcon(primitive: IconPrimitive): string {
  const { rect, viewBox, content, fill, stroke } = primitive;
  return (
    `<svg x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"` +
    ` viewBox="${escapeXml(viewBox)}"` +
    paintAttrs('fill', fill) +
    (stroke ? paintAttrs('stroke', stroke) : '') +
    opacityAttr(primitive.opacity) +
    `>${content}</svg>`
  );
}

function renderCanvas(primitive: CanvasPrimitive): string {
  const { rect, width, height, content } = primitive;
  return (
    `<svg x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"` +
    ` viewBox="0 0 ${num(width)} ${num(height)}" preserveAspectRatio="none"` +
    opacityAttr(primitive.opacity) +
    `>\n${content}\n</svg>`
  );
}

function renderImage(primitive: ImagePrimitive): string {
  const { rect, href } = primitive;
  return (
    `<image x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"` +
    ` preserveAspectRatio="none"${opacityAttr(primitive.opacity)} href="${escapeXml(href)}"/>`
  );
}

function renderPrimitive(primitive: ScenePrimitive, defs: Defs): string | null {
  switch (primitive.type) {
    case 'box':
      return renderBox(primitive, defs);
    case 'shadow':
      return renderShadow(primitive, defs);
    case 'text':
      return renderText(primitive);
    case 'icon':
      return renderIcon(primitive);
    case 'canvas':
      return renderCanvas(primitive);
    case 'image':
      return renderImage(primitive);
  }
}

function renderLine({ d, stroke, width }: SceneLine): string {
  return (
    `<path d="${escapeXml(roundPathData(d))}" fill="none"` +
    paintAttrs('stroke', stroke) +
    ` stroke-width="${num(width)}" stroke-linecap="round"/>`
  );
}

/** The scene as an SVG document */
export function renderSvg(
  scene: ExportScene,
  { fonts, watermark = true }: RenderSvgOptions
): string {
  const bounds = exportBounds(scene, watermark);
  const defs = new Defs();
  const body: string[] = [
    `<rect x="${num(bounds.x)}" y="${num(bounds.y)}" width="${num(bounds.width)}" height="${num(bounds.height)}"` +
      `${paintAttrs('fill', scene.background)}/>`,
  ];

  for (const line of scene.lines) {
    body.push(renderLine(line));
  }

  for (const node of scene.nodes) {
    body.push(`<g data-node="${escapeXml(node.id)}">`);
    for (const primitive of node.primitives) {
      const svg = renderPrimitive(primitive, defs);
      if (svg) body.push(svg);
    }
    body.push('</g>');
  }

  if (watermark) {
    body.push(watermarkMarkup(watermarkPlacement(scene)));
  }

  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}"` +
      ` viewBox="${num(bounds.x)} ${num(bounds.y)} ${num(bounds.width)} ${num(bounds.height)}">`,
  ];
  if (fonts || defs.items.length > 0) {
    out.push(`<defs>${fonts ? `<style>${fonts}</style>` : ''}${defs.items.join('')}</defs>`);
  }
  out.push(...body, '</svg>');
  return out.join('\n') + '\n';
}
