/** Download a Blob as a file using the anchor + object URL pattern. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Maximum pixel dimension for exported PNGs (per axis). */
const MAX_PNG_DIMENSION = 4096;

/** Rasterize an SVG blob to a PNG blob at the given scale. */
export function svgBlobToPng(
  svgBlob: Blob,
  width: number,
  height: number,
  scale: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();

    img.onload = () => {
      let canvasW = width * scale;
      let canvasH = height * scale;

      // Clamp to MAX_PNG_DIMENSION while preserving aspect ratio
      const maxDim = Math.max(canvasW, canvasH);
      if (maxDim > MAX_PNG_DIMENSION) {
        const clampScale = MAX_PNG_DIMENSION / maxDim;
        canvasW = Math.round(canvasW * clampScale);
        canvasH = Math.round(canvasH * clampScale);
      }

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to create canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);

      canvas.toBlob(
        blob => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to create PNG blob'));
          }
        },
        'image/png',
        1.0
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load SVG as image'));
    };

    img.src = url;
  });
}
