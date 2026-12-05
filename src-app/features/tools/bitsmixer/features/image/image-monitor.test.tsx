import { act, renderHook, waitFor } from '@testing-library/react';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { nodeSchemaOf } from '@shared/format/bitsmixer';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import type { BmSheet, ImageMonitorNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { projectGraph as project } from '@/bitsmixer/engine/graph-glue';
import { portsOf } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  detectImageType,
  fitScale,
  headerDimensions,
  imageHeader,
  MAX_IMAGE_BYTES,
  overLimit,
  placement,
  scaleOf,
  smoothed,
  zoomIn,
  zoomOut,
} from './image-model';
import { IMAGE_CHUNK, useImageData, type Decoded } from './use-image-data';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p))
  );
const be32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le16 = (v: number) => [v & 255, v >>> 8];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];

/** A PNG's signature and IHDR: what detection and the header read */
function pngHead(width: number, height: number): Uint8Array {
  return bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0, 0, 0, 13],
    'IHDR',
    be32(width),
    be32(height),
    [1, 0, 0, 0, 0],
    [0, 0, 0, 0]
  );
}

describe('the Image view’s type detection', () => {
  it('names each format by its signature', () => {
    expect(detectImageType(pngHead(1, 1))).toBe('png');
    expect(detectImageType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(detectImageType(bytes('GIF89a', le16(10), le16(20)))).toBe('gif');
    expect(detectImageType(bytes('GIF87a', le16(10), le16(20)))).toBe('gif');
    expect(detectImageType(bytes('RIFF', le32(100), 'WEBPVP8 '))).toBe('webp');
    expect(detectImageType(bytes('BM', new Array(24).fill(0)))).toBe('bmp');
    expect(detectImageType(bytes([0, 0, 1, 0, 1, 0]))).toBe('ico');
    expect(detectImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
  });

  it('takes an SVG after an XML declaration, white space, a byte-order mark, comments and a DOCTYPE', () => {
    expect(detectImageType(bytes('<?xml version="1.0"?>\n<svg>'))).toBe('svg');
    expect(detectImageType(bytes([0xef, 0xbb, 0xbf], '  \r\n<svg>'))).toBe('svg');
    expect(
      detectImageType(
        bytes('<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "x" "y">\n<svg>')
      )
    ).toBe('svg');
  });

  it('refuses what only looks like one', () => {
    expect(detectImageType(bytes('<svgx>'))).toBeNull();
    expect(detectImageType(bytes('<html><svg>'))).toBeNull();
    expect(detectImageType(bytes('<?xml version="1.0"?><root/>'))).toBeNull();
    expect(detectImageType(bytes('RIFF', le32(100), 'WAVE'))).toBeNull();
    // An icon directory with no images
    expect(detectImageType(bytes([0, 0, 1, 0, 0, 0]))).toBeNull();
    expect(detectImageType(bytes('{"a":1}'))).toBeNull();
    expect(detectImageType(new Uint8Array(0))).toBeNull();
    // A PNG cut inside its signature
    expect(detectImageType(bytes([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe('the Image view’s header sizes and limits', () => {
  it('reads each format’s size from its header', () => {
    expect(headerDimensions('png', pngHead(296, 300))).toEqual({ width: 296, height: 300 });
    expect(headerDimensions('gif', bytes('GIF89a', le16(10), le16(20)))).toEqual({
      width: 10,
      height: 20,
    });
    const bmp = bytes('BM', le32(0), le32(0), le32(54), le32(40), le32(64), le32(-32 >>> 0));
    expect(headerDimensions('bmp', bmp)).toEqual({ width: 64, height: 32 });
    const jpeg = bytes(
      [0xff, 0xd8],
      [0xff, 0xe0, 0, 4, 0, 0],
      [0xff, 0xc0, 0, 11, 8],
      [0x01, 0x2c],
      [0x02, 0x58],
      [3, 0, 0, 0]
    );
    expect(headerDimensions('jpeg', jpeg)).toEqual({ width: 600, height: 300 });
    const vp8x = bytes(
      'RIFF',
      le32(0),
      'WEBPVP8X',
      le32(10),
      [0, 0, 0, 0],
      [199, 0, 0],
      [99, 0, 0]
    );
    expect(headerDimensions('webp', vp8x)).toEqual({ width: 200, height: 100 });
    const ico = bytes(
      [0, 0, 1, 0, 2, 0],
      [16, 16],
      new Array(14).fill(0),
      [0, 0],
      new Array(14).fill(0)
    );
    expect(headerDimensions('ico', ico)).toEqual({ width: 256, height: 256 });
    expect(headerDimensions('svg', bytes('<svg>'))).toBeNull();
  });

  it('refuses more than 64 MiB, or more than 100 megapixels, and allows each at its limit', () => {
    expect(overLimit(MAX_IMAGE_BYTES, null)).toBeNull();
    expect(overLimit(MAX_IMAGE_BYTES + 1, null)).toEqual({
      kind: 'bytes',
      size: MAX_IMAGE_BYTES + 1,
    });
    expect(overLimit(10, { width: 10000, height: 10000 })).toBeNull();
    expect(overLimit(10, { width: 10000, height: 10001 })).toEqual({
      kind: 'pixels',
      width: 10000,
      height: 10001,
    });
    expect(overLimit(null, null)).toBeNull();
  });

  it('writes the header line', () => {
    const n = (x: number) => x.toLocaleString('en');
    expect(imageHeader('png', { width: 296, height: 296 }, '1.2 KiB', n)).toBe(
      'PNG · 296 × 296 · 1.2 KiB'
    );
    expect(imageHeader('svg', null, '410 B', n)).toBe('SVG · 410 B');
  });
});

describe('the Image view’s zoom', () => {
  it('fits the picture, up or down', () => {
    expect(fitScale({ width: 100, height: 50 }, { width: 400, height: 400 })).toBe(4);
    expect(fitScale({ width: 1000, height: 500 }, { width: 400, height: 400 })).toBe(0.4);
    expect(scaleOf('fit', 0.4)).toBe(0.4);
    expect(scaleOf(3, 0.4)).toBe(3);
  });

  it('steps by whole numbers, from Fit to the next above it, and back to Fit from 1:1', () => {
    expect(zoomIn('fit', 0.4)).toBe(1);
    expect(zoomIn('fit', 2.5)).toBe(3);
    expect(zoomIn(3, 2.5)).toBe(4);
    expect(zoomIn(16, 1)).toBe(16);
    expect(zoomOut(4)).toBe(3);
    expect(zoomOut(1)).toBe('fit');
    expect(zoomOut('fit')).toBe('fit');
  });

  it('keeps pixels square upscaled and smooths downscaled', () => {
    expect(smoothed(0.5)).toBe(true);
    expect(smoothed(1)).toBe(false);
    expect(smoothed(4)).toBe(false);
  });

  it('centres a small picture and keeps a large one’s pan inside its edges', () => {
    const small = placement({ width: 10, height: 10 }, { width: 100, height: 50 }, 2, null);
    expect(small).toMatchObject({ x: 40, y: 15, width: 20, height: 20 });
    const big = placement({ width: 100, height: 100 }, { width: 50, height: 50 }, 2, {
      x: 0,
      y: 1000,
    });
    // The pan stops where the picture's corner meets the view's
    expect(big.x).toBe(0);
    expect(big.y).toBe(50 - 200);
  });
});

// Generate QR's Image output into an Image view: the op is the engine's, the view the page's
const QR_PNG = pngHead(296, 296);
const VALUES: Record<string, BmInputValue> = { s1: { text: 'https://example.com' } };
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));

function qrSheet(zoom: ImageMonitorNode['zoom'] = 'fit'): BmSheet {
  const view: ImageMonitorNode = {
    id: 'v',
    x: 0,
    y: 0,
    kind: 'monitor.image',
    width: 360,
    height: 360,
    zoom,
  };
  return {
    nodes: [
      { id: 'qr', x: 0, y: 0, kind: 'op', op: 'generate.qr.make', params: { level: 'm' } },
      view,
    ],
    edges: [{ from: { node: 'qr', port: 'image' }, to: { node: 'v', port: 'in' } }],
  };
}

beforeEach(() => {
  useSheetStore.getState().reset();
  mockRequest.mockReset();
});

describe('Generate QR into an Image view', () => {
  it('runs the op in the engine and keeps the view out of it', () => {
    const g = projectGraph(qrSheet());
    expect(g.nodes.qr).toMatchObject({ type: 'op', op: 'generate.qr.make' });
    expect(g.nodes.v).toBeUndefined();
    expect(portsOf(qrSheet().nodes[1])).toEqual([{ id: 'in', direction: 'in', type: 'bytes' }]);
  });

  it('saves the zoom only when it isn’t Fit, and reads it back', () => {
    const fit = qrSheet().nodes[1];
    const doc = nodeToDoc(fit) as Record<string, unknown>;
    expect(doc).toEqual({
      id: 'v',
      type: 'monitor',
      monitorType: 'image',
      kindVersion: 1,
      x: 0,
      y: 0,
      width: 360,
      height: 360,
    });
    expect(nodeSchemaOf(doc)?.safeParse(doc).success).toBe(true);
    expect(nodeFromDoc(doc as never)).toEqual(fit);
    const three = qrSheet(3).nodes[1];
    const doc3 = nodeToDoc(three) as Record<string, unknown>;
    expect(doc3).toMatchObject({ zoom: 3 });
    expect(nodeFromDoc(doc3 as never)).toEqual(three);
    // A zoom out of range reads as Fit
    expect(nodeFromDoc({ ...doc3, zoom: 99 } as never)).toMatchObject({ zoom: 'fit' });
  });

  it('reads the PNG in windows, decodes it in the page and has its header', async () => {
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: QR_PNG.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (): Promise<Decoded> =>
        Promise.resolve({
          dims: { width: 296, height: 296 },
          picture: {} as CanvasImageSource,
          release: jest.fn(),
        })
    );
    const { result } = renderHook(() => useImageData('qr', 'image', 'k1', decode));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(mockRequest).toHaveBeenCalledWith('qr', 'image', 0, IMAGE_CHUNK, expect.any(Object));
    expect(decode).toHaveBeenCalledWith('png', expect.any(Blob));
    const ready = result.current as Extract<typeof result.current, { state: 'ready' }>;
    expect(ready.type).toBe('png');
    expect(ready.dims).toEqual({ width: 296, height: 296 });
    expect(ready.size).toBe(QR_PNG.length);
  });

  it('shows other bytes as not an image, with their first bytes', async () => {
    const text = bytes('https://example.com');
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: text, size: text.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn();
    const { result } = renderHook(() => useImageData('qr', 'text', 'k2', decode));
    await waitFor(() => expect(result.current.state).toBe('notImage'));
    expect(decode).not.toHaveBeenCalled();
    const r = result.current as Extract<typeof result.current, { state: 'notImage' }>;
    expect([...r.head]).toEqual([...text.slice(0, 16)]);
  });

  it('refuses a header past 100 megapixels before decoding, and a decode failure in words', async () => {
    const huge = pngHead(20000, 20000);
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: huge, size: huge.length }),
      cancel: jest.fn(),
    });
    const decode = jest.fn(
      (): Promise<Decoded> => Promise.reject(new Error('The source image could not be decoded.'))
    );
    const { result, rerender } = renderHook(({ key }) => useImageData('qr', 'image', key, decode), {
      initialProps: { key: 'k3' },
    });
    await waitFor(() => expect(result.current.state).toBe('over'));
    expect(decode).not.toHaveBeenCalled();
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: QR_PNG.length }),
      cancel: jest.fn(),
    });
    act(() => rerender({ key: 'k4' }));
    await waitFor(() => expect(result.current.state).toBe('decodeFailed'));
    expect(result.current).toMatchObject({
      type: 'png',
      message: 'The source image could not be decoded.',
    });
  });

  it('refuses a value over 64 MiB from its size, without reading on', async () => {
    mockRequest.mockReturnValue({
      result: Promise.resolve({ bytes: QR_PNG, size: MAX_IMAGE_BYTES + 1 }),
      cancel: jest.fn(),
    });
    const decode = jest.fn();
    const { result } = renderHook(() => useImageData('qr', 'image', 'k5', decode));
    await waitFor(() => expect(result.current.state).toBe('over'));
    expect(result.current).toMatchObject({ limit: { kind: 'bytes', size: MAX_IMAGE_BYTES + 1 } });
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });
});
