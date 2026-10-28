import { base64FromDataUrl, blobToBase64 } from './filesystem';

describe('base64FromDataUrl', () => {
  it('returns the data after the comma', () => {
    expect(base64FromDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
  });

  it('keeps the data whole when it is empty or long', () => {
    expect(base64FromDataUrl('data:application/octet-stream;base64,')).toBe('');
    const long = 'A'.repeat(4 * 100_000);
    expect(base64FromDataUrl(`data:image/png;base64,${long}`)).toBe(long);
  });

  it('accepts a media type with parameters', () => {
    expect(base64FromDataUrl('data:image/svg+xml;charset=utf-8;base64,PHN2Zy8+')).toBe('PHN2Zy8+');
  });

  it('rejects a URL that is not base64 data', () => {
    expect(() => base64FromDataUrl('data:text/plain,hello')).toThrow('Not a base64 data URL');
    expect(() => base64FromDataUrl('blob:http://localhost/1')).toThrow('Not a base64 data URL');
    expect(() => base64FromDataUrl('iVBORw0KGgo=')).toThrow('Not a base64 data URL');
  });
});

describe('blobToBase64', () => {
  it('reads a Blob as standard base64', async () => {
    const bytes = new Uint8Array([0, 1, 2, 0xfb, 0xff, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const blob = new Blob([bytes], { type: 'image/png' });

    await expect(blobToBase64(blob)).resolves.toBe(Buffer.from(bytes).toString('base64'));
  });

  it('reads a Blob without a type', async () => {
    await expect(blobToBase64(new Blob(['Δ\n']))).resolves.toBe(
      Buffer.from('Δ\n', 'utf8').toString('base64')
    );
  });
});
