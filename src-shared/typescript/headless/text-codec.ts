/** `TextEncoder` and `TextDecoder` on the program's own codecs (src-shared/cpp/bineye/text) */
import type { HostEncoding } from './host';

const LABELS: Readonly<Record<string, HostEncoding>> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'utf-16le': 'utf-16le',
  'utf-16': 'utf-16le',
  'utf-16be': 'utf-16be',
};

export class HostTextEncoder {
  readonly encoding = 'utf-8';

  encode(text = ''): Uint8Array<ArrayBuffer> {
    return new Uint8Array(bineyeHost.encodeUtf8(text));
  }
}

export class HostTextDecoder {
  readonly encoding: HostEncoding;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false }: TextDecoderOptions = {}) {
    const encoding = LABELS[label.trim().toLowerCase()];
    if (!encoding) throw new RangeError(`no text encoding "${label}" here`);
    this.encoding = encoding;
    this.fatal = fatal;
    this.ignoreBOM = ignoreBOM;
  }

  decode(
    input: ArrayBufferView | ArrayBufferLike = new ArrayBuffer(0),
    options?: TextDecodeOptions
  ): string {
    if (options?.stream) throw new TypeError('a text decoded in pieces is not supported here');
    const view = ArrayBuffer.isView(input) ? input : new Uint8Array(input);
    const text = bineyeHost.decodeText(
      this.encoding,
      view.buffer,
      view.byteOffset,
      view.byteLength,
      this.fatal,
      this.ignoreBOM
    );
    if (text === null) throw new TypeError('the bytes are not valid text');
    return text;
  }
}
