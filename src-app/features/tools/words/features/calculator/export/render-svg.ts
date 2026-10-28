/**
 * Export scene → SVG text. Pure (no DOM, no globals) and deterministic: numbers rounded to 2
 * decimals, attributes in a fixed order, primitives in scene (DOM) order. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#3-render.
 */
import type {
  BoxPrimitive,
  ExportScene,
  IconPrimitive,
  ImagePrimitive,
  Paint,
  SceneLine,
  ScenePrimitive,
  TextPrimitive,
} from './scene';

export interface RenderSvgOptions {
  /** `@font-face` rules for `<defs><style>` (`fonts.ts`); empty for none */
  fonts: string;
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

/** A rounded rectangle with per-corner radii as path data */
function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  [tl, tr, br, bl]: [number, number, number, number]
): string {
  const arc = (r: number, ex: number, ey: number) =>
    r > 0 ? ` A${num(r)} ${num(r)} 0 0 1 ${num(ex)} ${num(ey)}` : '';
  return (
    `M${num(x + tl)} ${num(y)}` +
    ` H${num(x + w - tr)}` +
    arc(tr, x + w, y + tr) +
    ` V${num(y + h - br)}` +
    arc(br, x + w - br, y + h) +
    ` H${num(x + bl)}` +
    arc(bl, x, y + h - bl) +
    ` V${num(y + tl)}` +
    arc(tl, x + tl, y) +
    ' Z'
  );
}

function renderBox({ rect, radius, fill, border }: BoxPrimitive): string | null {
  if (!fill && !border) return null;
  // The stroke is centred on its path: inset by half the border so it stays inside the box
  const bw = border?.width ?? 0;
  const inset = bw / 2;
  const x = rect.x + inset;
  const y = rect.y + inset;
  const w = rect.width - bw;
  const h = rect.height - bw;
  if (w <= 0 || h <= 0) return null;

  const outer = fitRadii(radius, rect.width, rect.height);
  const radii = outer.map(r => Math.max(0, r - inset)) as [number, number, number, number];
  const paint =
    paintAttrs('fill', fill) +
    (border ? `${paintAttrs('stroke', border.paint)} stroke-width="${num(bw)}"` : '');

  const [tl, tr, br, bl] = radii;
  if (tl === tr && tr === br && br === bl) {
    const rx = tl > 0 ? ` rx="${num(tl)}"` : '';
    return `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${rx}${paint}/>`;
  }
  return `<path d="${roundedRectPath(x, y, w, h, radii)}"${paint}/>`;
}

function renderText({ x, y, anchor, text, font, fill, letterSpacing }: TextPrimitive): string {
  // Double quotes in the family stack would end the attribute
  const family = font.family.replace(/"/g, "'");
  return (
    `<text x="${num(x)}" y="${num(y)}"` +
    (anchor !== 'start' ? ` text-anchor="${anchor}"` : '') +
    ` font-family="${escapeXml(family)}" font-size="${num(font.size)}" font-weight="${font.weight}"` +
    (font.style !== 'normal' ? ` font-style="${font.style}"` : '') +
    (letterSpacing !== 0 ? ` letter-spacing="${num(letterSpacing)}"` : '') +
    paintAttrs('fill', fill) +
    ` xml:space="preserve">${escapeXml(text)}</text>`
  );
}

function renderIcon({ rect, viewBox, content, fill, stroke }: IconPrimitive): string {
  return (
    `<svg x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"` +
    ` viewBox="${escapeXml(viewBox)}"` +
    paintAttrs('fill', fill) +
    (stroke ? paintAttrs('stroke', stroke) : '') +
    `>${content}</svg>`
  );
}

function renderImage({ rect, href }: ImagePrimitive): string {
  return (
    `<image x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"` +
    ` preserveAspectRatio="none" href="${escapeXml(href)}"/>`
  );
}

function renderPrimitive(primitive: ScenePrimitive): string | null {
  switch (primitive.type) {
    case 'box':
      return renderBox(primitive);
    case 'text':
      return renderText(primitive);
    case 'icon':
      return renderIcon(primitive);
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
export function renderSvg(scene: ExportScene, { fonts }: RenderSvgOptions): string {
  const { bounds } = scene;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}"` +
      ` viewBox="${num(bounds.x)} ${num(bounds.y)} ${num(bounds.width)} ${num(bounds.height)}">`,
  ];

  if (fonts) {
    out.push(`<defs><style>${fonts}</style></defs>`);
  }

  out.push(
    `<rect x="${num(bounds.x)}" y="${num(bounds.y)}" width="${num(bounds.width)}" height="${num(bounds.height)}"` +
      `${paintAttrs('fill', scene.background)}/>`
  );

  for (const line of scene.lines) {
    out.push(renderLine(line));
  }

  for (const node of scene.nodes) {
    out.push(`<g data-node="${escapeXml(node.id)}">`);
    for (const primitive of node.primitives) {
      const svg = renderPrimitive(primitive);
      if (svg) out.push(svg);
    }
    out.push('</g>');
  }

  out.push('</svg>');
  return out.join('\n') + '\n';
}
