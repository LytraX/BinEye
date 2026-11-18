/**
 * The web fonts an export embeds: the latin woff2 of each loaded face of a family its text uses
 * (Inter today), as `@font-face` rules with data URLs. The files are the ones the app's
 * `@fontsource` CSS already loaded (`measure-scene.ts` finds them), fetched again from the cache.
 * See docs/en/architecture/sheets/calculator/EXPORT.md#shared-rules (Fonts).
 */

/** A loaded `@font-face` the export embeds */
export interface FontFaceSource {
  /** The family name, unquoted */
  family: string;
  weight: string;
  style: string;
  /** Absolute URL of the woff2 file */
  url: string;
}

const cache = new Map<string, Promise<string>>();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** A font file as base64, fetched once per URL */
function fontBase64(url: string): Promise<string> {
  let pending = cache.get(url);
  if (!pending) {
    pending = fetch(url)
      .then(response => {
        if (!response.ok) throw new Error(`Failed to load the font ${url}`);
        return response.arrayBuffer();
      })
      .then(buffer => toBase64(new Uint8Array(buffer)));
    pending.catch(() => cache.delete(url));
    cache.set(url, pending);
  }
  return pending;
}

/** The `@font-face` rule of a font file */
export function fontFaceRule(face: Omit<FontFaceSource, 'url'>, base64: string): string {
  return (
    `@font-face{font-family:'${face.family}';font-style:${face.style};` +
    `font-weight:${face.weight};src:url(data:font/woff2;base64,${base64}) format('woff2');}`
  );
}

/** The `@font-face` rules of the faces, one per line */
export async function embeddedFontCss(faces: readonly FontFaceSource[]): Promise<string> {
  const rules = await Promise.all(
    faces.map(async face => fontFaceRule(face, await fontBase64(face.url)))
  );
  return rules.join('\n');
}
