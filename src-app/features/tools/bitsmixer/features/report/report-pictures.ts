import {
  drawnSize,
  fitScale,
  IMAGE_MIME,
  overLimit,
  scaleOf,
} from '@shared/tools/bitsmixer/image-model';
import { reportError } from '@shared/tools/bitsmixer/report/errors';
import { reportImageData } from '@shared/tools/bitsmixer/report/images';
import { reportPalette } from '@shared/tools/bitsmixer/report/palette';
import {
  REPORT_VIEW_WIDTH as WIDTH,
  type ReportPictures,
} from '@shared/tools/bitsmixer/report/view-export';
import { barsOf } from '@shared/tools/bitsmixer/entropy/counts';
import { drawEntropyChart } from '../entropy/entropy-chart';
import { decodeImage } from '../image/use-image-data';

/** The Entropy picture in the page's own colours */
const CHART_COLOURS = {
  axis: reportPalette.fg,
  grid: reportPalette.rule,
  bar: reportPalette.link,
  barRange: '#245da366',
  selected: reportPalette.error,
  hover: reportPalette.soft,
};

function canvas(width: number, height: number) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const context = image.getContext('2d');
  if (!context) throw reportError('canvas');
  return { image, context };
}

/** A Report's charts and pictures, drawn on a canvas as the page shows them */
export const canvasPictures: ReportPictures = {
  entropy({ settings: { mode, height }, values, counts, list, axisEnd }) {
    const { image, context } = canvas(WIDTH, height);
    context.fillStyle = reportPalette.bg;
    context.fillRect(0, 0, WIDTH, height);
    drawEntropyChart(
      context,
      {
        width: WIDTH,
        height,
        mode,
        values,
        count: values.length,
        total: values.length,
        counts: list ? barsOf(list) : counts,
        touching: list !== null,
        selected: null,
        axisEnd,
      },
      null,
      CHART_COLOURS
    );
    return { kind: 'image', data: image.toDataURL('image/png') };
  },

  async image({ type, bytes, header, settings }) {
    const decoded = await decodeImage(
      type,
      new Blob([bytes as BlobPart], { type: IMAGE_MIME[type] }),
      header
    );
    try {
      if (overLimit(bytes.length, decoded.dims)) throw reportError('imageLimits');
      const dims = drawnSize(decoded.dims);
      const scale = scaleOf(
        settings.zoom,
        fitScale(dims, { width: WIDTH, height: settings.height })
      );
      let data: string;
      if (type === 'png') {
        data = reportImageData(bytes)?.data ?? '';
      } else {
        const { image, context } = canvas(dims.width, dims.height);
        context.drawImage(decoded.picture, 0, 0, dims.width, dims.height);
        data = image.toDataURL('image/png');
      }
      if (!data.startsWith('data:image/png')) throw reportError('imageExport');
      return { kind: 'image', data, displayWidth: Math.max(1, Math.round(dims.width * scale)) };
    } finally {
      decoded.release();
    }
  },
};
