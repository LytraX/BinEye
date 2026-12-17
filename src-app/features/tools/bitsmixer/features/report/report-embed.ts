import { headerDimensions, IMAGE_MIME, overLimit } from '@shared/tools/bitsmixer/image-model';
import { REPORT_IMAGE_MAX, reportImageData } from '@shared/tools/bitsmixer/report/images';
import { reportError } from '@shared/tools/bitsmixer/report/errors';
import { decodeImage } from '../image/use-image-data';

export async function embedReportImage(url: string, file?: Blob): Promise<Uint8Array> {
  if (!file) {
    const address = new URL(url);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
      throw reportError('address');
    const response = await fetch(address.href, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }).catch(() => {
      throw reportError('fetch');
    });
    if (!response.ok) throw reportError('status', { status: String(response.status) });
    const reader = response.body?.getReader();
    if (!reader) throw reportError('emptyImage');
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > REPORT_IMAGE_MAX) throw reportError('imageSize');
        parts.push(new Uint8Array(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    file = new Blob(parts);
  }
  if (file.size > REPORT_IMAGE_MAX) throw reportError('imageSize');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = reportImageData(bytes);
  if (!image || image.type === 'bmp' || image.type === 'ico') throw reportError('imageType');
  const decoded = await decodeImage(
    image.type,
    new Blob([bytes], { type: IMAGE_MIME[image.type] }),
    headerDimensions(image.type, bytes)
  );
  try {
    if (overLimit(file.size, decoded.dims)) throw reportError('imageDimensions');
    return bytes;
  } finally {
    decoded.release();
  }
}
