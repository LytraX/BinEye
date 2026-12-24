/**
 * What a byte value is: its media type, a short name and the extension a file of it takes. The
 * detection is the app's: the Image view's signatures (an SVG and an icon among them) and the
 * name Save the data as a file… gives (`save-name.ts`), then the engine's format detection, which
 * each window of a value carries (the Detect format op's). This file only names what they found
 */
import type { FormatDetection, FormatMatch } from '../format/detection/types';
import { detectImageType, IMAGE_LABEL, IMAGE_MIME } from '../tools/bitsmixer/image-model';
import { extensionOf } from '../tools/bitsmixer/save-name';

export interface Media {
  /** Its media type (RFC 6838); `application/octet-stream` when nothing is known */
  type: string;
  name: string;
  /** With its dot */
  extension: string;
}

/** What Encode image writes */
export const PNG_MEDIA: Media = { type: 'image/png', name: 'PNG', extension: '.png' };

export const UNKNOWN_MEDIA: Media = {
  type: 'application/octet-stream',
  name: 'bytes',
  extension: '.bin',
};

/**
 * Each format the engine detects (src-shared/cpp/bineye/detect/formats.inc, by its id): its media
 * type and extension. One with no registered type has the one programs use for it
 */
export const FORMAT_MEDIA: Readonly<Record<string, readonly [type: string, extension: string]>> = {
  mz: ['application/x-dosexec', '.exe'],
  pe32: ['application/vnd.microsoft.portable-executable', '.exe'],
  'pe32+': ['application/vnd.microsoft.portable-executable', '.exe'],
  ne: ['application/x-dosexec', '.exe'],
  le: ['application/x-dosexec', '.exe'],
  lx: ['application/x-dosexec', '.exe'],
  dos: ['application/x-dosexec', '.exe'],
  elf32: ['application/x-elf', '.elf'],
  elf64: ['application/x-elf', '.elf'],
  macho32: ['application/x-mach-binary', '.macho'],
  macho64: ['application/x-mach-binary', '.macho'],
  'macho-fat': ['application/x-mach-binary', '.macho'],
  class: ['application/java-vm', '.class'],
  wasm: ['application/wasm', '.wasm'],
  dex: ['application/vnd.android.dex', '.dex'],
  zip: ['application/zip', '.zip'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
  jar: ['application/java-archive', '.jar'],
  apk: ['application/vnd.android.package-archive', '.apk'],
  epub: ['application/epub+zip', '.epub'],
  odf: ['application/zip', '.zip'],
  tar: ['application/x-tar', '.tar'],
  '7z': ['application/x-7z-compressed', '.7z'],
  rar4: ['application/vnd.rar', '.rar'],
  rar5: ['application/vnd.rar', '.rar'],
  rar14: ['application/vnd.rar', '.rar'],
  'zip-local': ['application/zip', '.zip'],
  gzip: ['application/gzip', '.gz'],
  zlib: ['application/zlib', '.zz'],
  bzip2: ['application/x-bzip2', '.bz2'],
  xz: ['application/x-xz', '.xz'],
  lzma: ['application/x-lzma', '.lzma'],
  zstd: ['application/zstd', '.zst'],
  'zstd-skippable': ['application/zstd', '.zst'],
  jpeg: ['image/jpeg', '.jpg'],
  png: ['image/png', '.png'],
  gif: ['image/gif', '.gif'],
  webp: ['image/webp', '.webp'],
  tiff: ['image/tiff', '.tif'],
  cr2: ['image/x-canon-cr2', '.cr2'],
  dng: ['image/x-adobe-dng', '.dng'],
  bmp: ['image/bmp', '.bmp'],
  isobmff: ['video/mp4', '.mp4'],
  avif: ['image/avif', '.avif'],
  heic: ['image/heic', '.heic'],
  heif: ['image/heif', '.heif'],
  m4a: ['audio/mp4', '.m4a'],
  mp4: ['video/mp4', '.mp4'],
  mov: ['video/quicktime', '.mov'],
  '3gp': ['video/3gpp', '.3gp'],
  '3g2': ['video/3gpp2', '.3g2'],
  ebml: ['video/x-matroska', '.mkv'],
  mkv: ['video/x-matroska', '.mkv'],
  webm: ['video/webm', '.webm'],
  avi: ['video/x-msvideo', '.avi'],
  flv: ['video/x-flv', '.flv'],
  asf: ['video/x-ms-asf', '.asf'],
  wmv: ['video/x-ms-wmv', '.wmv'],
  wma: ['audio/x-ms-wma', '.wma'],
  id3: ['audio/mpeg', '.mp3'],
  flac: ['audio/flac', '.flac'],
  ogg: ['audio/ogg', '.ogg'],
  wav: ['audio/wav', '.wav'],
  aiff: ['audio/aiff', '.aiff'],
  mp3: ['audio/mpeg', '.mp3'],
  pdf: ['application/pdf', '.pdf'],
  rtf: ['application/rtf', '.rtf'],
  cfb: ['application/x-cfb', '.cfb'],
  sqlite: ['application/vnd.sqlite3', '.sqlite'],
  iso9660: ['application/x-iso9660-image', '.iso'],
  lnk: ['application/x-ms-shortcut', '.lnk'],
  midi: ['audio/midi', '.mid'],
  ttf: ['font/ttf', '.ttf'],
  otf: ['font/otf', '.otf'],
  ttc: ['font/collection', '.ttc'],
  woff: ['font/woff', '.woff'],
  woff2: ['font/woff2', '.woff2'],
  pem: ['application/x-pem-file', '.pem'],
  dmg: ['application/x-apple-diskimage', '.dmg'],
  bplist: ['application/x-bplist', '.plist'],
  'xml-plist': ['application/x-plist', '.plist'],
};

/**
 * The engine's match that says the most of the value as a whole: one at its start, a child format
 * (a .docx in a ZIP) before its parent, a weak signature only once confirmed
 */
function bestMatch(formats: FormatDetection | undefined): FormatMatch | undefined {
  const whole = (formats?.matches ?? []).filter(
    match => match.offset === 0 && (match.strength !== 'weak' || match.confirmation === 'passed')
  );
  return whole.reduce<FormatMatch | undefined>(
    (best, match) => (!best || match.chain.length > best.chain.length ? match : best),
    undefined
  );
}

const TEXT_MEDIA: Record<string, Media> = {
  '.json': { type: 'application/json', name: 'JSON', extension: '.json' },
  '.txt': { type: 'text/plain', name: 'text', extension: '.txt' },
};

/**
 * What bytes are, from their first ones (`whole` when they're all of the value) and what the
 * engine found in them
 */
export function mediaOf(head: Uint8Array, whole: boolean, formats?: FormatDetection): Media {
  const image = detectImageType(head);
  if (image)
    return {
      type: IMAGE_MIME[image],
      name: IMAGE_LABEL[image],
      extension: extensionOf(head, whole),
    };
  const match = bestMatch(formats);
  if (match) {
    const [type, extension] = FORMAT_MEDIA[match.id] ?? [
      UNKNOWN_MEDIA.type,
      UNKNOWN_MEDIA.extension,
    ];
    return { type, name: match.title, extension };
  }
  return TEXT_MEDIA[extensionOf(head, whole)] ?? UNKNOWN_MEDIA;
}

/** The image types an agent's client shows as a picture: those the MCP image content is sent for */
export const PICTURE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** Whether a type detected in bytes is text an agent reads as it is */
export const isTextMedia = ({ type }: Media) =>
  type.startsWith('text/') ||
  type === 'application/json' ||
  type === 'application/xml' ||
  type === 'image/svg+xml';
