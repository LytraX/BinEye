/**
 * What Raster operation and Compare images say under their rows: which of their pictures gave the
 * colours of its palette, which is grey beside one in colour, which was compared at 16 bits and has
 * 8, and how many pixels differ.
 */
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ImageInfo, PixelFormat } from '@shared/tools/bitsmixer/image-value';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { opText } from '@shared/tools/bitsmixer/ops';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { useOutputState, useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import styles from '@/bitsmixer/features/image/decode-view.module.scss';

export const RASTER_OPERATION = 'image.combine.raster';
export const COMPARE_IMAGES = 'image.compare.images';

const isWide = (format: PixelFormat): boolean => format.startsWith('grey16') || format === 'rgba16';

const isGrey = (format: PixelFormat): boolean => format.startsWith('grey');

export type PictureChange = 'palette' | 'grey' | 'widened';

/** Where a picture's colours come from, when its format has none; `others` are those beside it */
export function coloursFrom(format: PixelFormat, others: readonly PixelFormat[]): PictureChange[] {
  if (format === 'index8') return ['palette'];
  return isGrey(format) && !others.every(isGrey) ? ['grey'] : [];
}

/** What Compare images did to each of its two pictures before it compared them */
export function comparedAs(a: PixelFormat, b: PixelFormat): [PictureChange[], PictureChange[]] {
  const changes = (one: PixelFormat, other: PixelFormat): PictureChange[] => {
    const found = coloursFrom(one, [other]);
    return isWide(other) && !isWide(one) ? [...found, 'widened'] : found;
  };
  return [changes(a, b), changes(b, a)];
}

/** The codes of the named operations (raster_operation.cpp, codeOf) */
export const RASTER_CODES: Readonly<Record<string, number>> = {
  srccopy: 0xcc,
  srcpaint: 0xee,
  srcand: 0x88,
  srcinvert: 0x66,
  srcerase: 0x44,
  notsrccopy: 0x33,
  notsrcerase: 0x11,
  mergecopy: 0xc0,
  mergepaint: 0xbb,
  patcopy: 0xf0,
  patpaint: 0xfb,
  patinvert: 0x5a,
  dstinvert: 0x55,
  blackness: 0x00,
  whiteness: 0xff,
};

/** Whether an operation's result depends on its source and on its pattern: the engine reads no other */
export function rasterReads(code: number): { source: boolean; pattern: boolean } {
  return {
    source: ((code ^ (code >> 2)) & 0x33) !== 0,
    pattern: ((code ^ (code >> 4)) & 0x0f) !== 0,
  };
}

function useWiredPicture(nodeId: string, port: string): ImageInfo | null {
  const { source } = useWiredSource(nodeId, port);
  return useImageFacts(
    source?.resultId ?? null,
    source && !source.first ? source.port : undefined,
    source?.type === 'image'
  );
}

/** "Source: Index 8, through its palette" */
function PictureLine({
  op,
  port,
  format,
  changes,
}: {
  op: string;
  port: string;
  format: PixelFormat;
  changes: readonly PictureChange[];
}) {
  const { t } = useTranslation();
  if (!changes.length) return null;
  const said = changes.map(change => t(`tools.bitsmixer.nodes.pictures.${change}`));
  return (
    <div className={`${styles.line} ${styles.quiet}`} data-bm-picture-note={port}>
      {t('tools.bitsmixer.nodes.pictures.one', {
        name: opText(op, `ports.${port}.label`),
        what: [t(`tools.bitsmixer.image.formats.${format}`), ...said].join(', '),
      })}
    </div>
  );
}

export function RasterNote({ nodeId, params }: { nodeId: string; params: OpNode['params'] }) {
  const wiredSource = useWiredPicture(nodeId, 'source');
  const destination = useWiredPicture(nodeId, 'destination');
  const wiredPattern = useWiredPicture(nodeId, 'pattern');
  const wiredCode = useWiredSource(nodeId, 'code');
  const byWire = wiredCode.value && readNumber(wiredCode.value.head);
  const byNumber = wiredCode.source
    ? byWire?.kind === 'integer'
      ? Number(byWire.value)
      : null
    : Number(params.code);
  const { operation } = params;
  const code = (typeof operation === 'string' ? RASTER_CODES[operation] : undefined) ?? byNumber;
  const reads = code === null ? { source: false, pattern: false } : rasterReads(code);
  const source = reads.source ? wiredSource : null;
  const pattern = reads.pattern ? wiredPattern : null;
  const formats = [source, destination, pattern].flatMap(picture => picture?.format ?? []);
  return Object.entries({ source, destination, pattern }).map(
    ([port, picture]) =>
      picture && (
        <PictureLine
          key={port}
          op={RASTER_OPERATION}
          port={port}
          format={picture.format}
          changes={coloursFrom(picture.format, formats)}
        />
      )
  );
}

/** "0 of 65,536 pixels differ" */
export function differText(different: bigint | number, total: number): string {
  return i18n.t('tools.bitsmixer.nodes.pictures.differ', {
    count: Number(different),
    different: different.toLocaleString(i18n.language),
    total: total.toLocaleString(i18n.language),
  });
}

/** Compare images' rectangle in the words of its row, which its JSON doesn't fit */
export function whereText(json: string): string | null {
  let where: Record<string, unknown> | null;
  try {
    where = JSON.parse(json);
  } catch {
    return null;
  }
  const { width, height, left: x, top: y } = where ?? {};
  if ([width, height, x, y].some(value => typeof value !== 'number')) return null;
  return i18n.t('tools.bitsmixer.nodes.decode.place', { width, height, x, y });
}

export function CompareNote({ nodeId }: { nodeId: string }) {
  const a = useWiredPicture(nodeId, 'a');
  const b = useWiredPicture(nodeId, 'b');
  const different = useOutputState(a && b ? nodeId : null, 'different')?.value;
  if (!a || !b) return null;
  const count = different ? readNumber(different.head) : null;
  const [ofA, ofB] = comparedAs(a.format, b.format);
  return (
    <>
      {count?.kind === 'integer' && (
        <div className={styles.line} data-bm-pixels-differ>
          {differText(count.value, a.width * a.height)}
        </div>
      )}
      <PictureLine op={COMPARE_IMAGES} port="a" format={a.format} changes={ofA} />
      <PictureLine op={COMPARE_IMAGES} port="b" format={b.format} changes={ofB} />
    </>
  );
}
