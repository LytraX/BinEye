import { detectImageType, headerDimensions, overLimit, type ImageType } from '../image/image-model';
import { decodeImage } from '../image/use-image-data';
import { REPORT_IMAGE_MAX } from '@shared/tools/bitsmixer/projection/node-sources';

export { REPORT_IMAGE_MAX };
const mime: Record<ImageType, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};
const dataPattern =
  /^data:(image\/(?:png|jpeg|gif|webp|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml))(;base64)?,(.*)$/is;

function dataFor(bytes: Uint8Array, type: ImageType): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return `data:${mime[type]};base64,${native.call(bytes)}`;
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return `data:${mime[type]};base64,${btoa(binary)}`;
}

export function reportImageData(bytes: Uint8Array): { data: string; type: ImageType } | null {
  if (bytes.length > REPORT_IMAGE_MAX) return null;
  const type = detectImageType(bytes);
  if (!type || overLimit(bytes.length, headerDimensions(type, bytes))) return null;
  return { data: dataFor(bytes, type), type };
}

const normalized = new Map<string, string | null>();

/** Recheck data from an opened document as well as data typed in Markdown. */
export function safeImageData(value: string): string | null {
  if (value.slice(0, 5).toLowerCase() !== 'data:') return null;
  if (normalized.has(value)) return normalized.get(value) ?? null;
  const result = normalizeData(value);
  if (value.length < REPORT_IMAGE_MAX * 1.4) {
    const oldest = normalized.keys().next().value;
    if (normalized.size >= 8 && oldest !== undefined) normalized.delete(oldest);
    normalized.set(value, result);
  }
  return result;
}

function normalizeData(value: string): string | null {
  if (value.length > REPORT_IMAGE_MAX * 3 + 64) return null;
  const match = dataPattern.exec(value);
  if (!match) return null;
  try {
    const bytes = match[2]
      ? Uint8Array.from(atob(match[3]), char => char.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(match[3]));
    const image = reportImageData(bytes);
    if (!image) return null;
    return image.data;
  } catch {
    return null;
  }
}

export async function embedReportImage(url: string, file?: Blob): Promise<Uint8Array> {
  if (!file) {
    const address = new URL(url);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
      throw new Error('Use an HTTP or HTTPS image address.');
    const response = await fetch(address.href, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }).catch(() => {
      throw new Error('Could not fetch the image. The server may disallow cross-origin access.');
    });
    if (!response.ok) throw new Error(`The server returned HTTP ${response.status}.`);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('The server returned an empty image.');
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > REPORT_IMAGE_MAX) throw new Error('The image exceeds 10 MB.');
        parts.push(new Uint8Array(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    file = new Blob(parts);
  }
  if (file.size > REPORT_IMAGE_MAX) throw new Error('The image exceeds 10 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = reportImageData(bytes);
  if (!image || image.type === 'bmp' || image.type === 'ico')
    throw new Error('Choose a PNG, JPEG, GIF, WebP or SVG image within the display limits.');
  const decoded = await decodeImage(
    image.type,
    new Blob([bytes], { type: mime[image.type] }),
    headerDimensions(image.type, bytes)
  );
  try {
    if (overLimit(file.size, decoded.dims)) throw new Error('The image dimensions are too large.');
    return bytes;
  } finally {
    decoded.release();
  }
}
