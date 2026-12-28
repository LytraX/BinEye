/**
 * What Raster operation and Compare images say under their rows: which of their pictures gave the
 * colours of its palette, which is grey beside one in colour, which was compared at 16 bits and has
 * 8, and how many pixels differ.
 */
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ImageInfo, PixelFormat } from '@shared/tools/bitsmixer/image-value';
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
  const changes = (one: PixelFormat, other: PixelFormat): PictureChange[] => [
    ...coloursFrom(one, [other]),
    ...(isWide(other) && !isWide(one) ? (['widened'] as const) : []),
  ];
  return [changes(a, b), changes(b, a)];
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

export function RasterNote({ nodeId }: { nodeId: string }) {
  const source = useWiredPicture(nodeId, 'source');
  const destination = useWiredPicture(nodeId, 'destination');
  const pattern = useWiredPicture(nodeId, 'pattern');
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
