// The default number options use a dot and no group separator. The engine reads the value.
export function numberConstantText(value: string, form: string): string {
  const text = value.replace(/^[ \t\n\r\v\f\u00a0\u202f]+|[ \t\n\r\v\f\u00a0\u202f]+$/g, '');
  const prefix = form === 'hex' ? '0x' : form === 'bin' ? '0b' : form === 'oct' ? '0o' : '';
  const hasPrefix = text.replace(/^[+-]/, '').toLowerCase().startsWith(prefix);
  return hasPrefix ? text : text.replace(/^([+-]?)/, `$1${prefix}`);
}

export function numberConstantFits(value: string, form: string): boolean {
  const text = numberConstantText(value, form);
  if (/\s/.test(text)) return false;
  if (/^[+-]?(?:0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)$/i.test(text)) {
    const negative = text.startsWith('-');
    const unsigned = text.replace(/^[+-]/, '');
    const radix = /^0[xbo]/i.test(unsigned) ? unsigned.slice(0, 2) : '';
    const digits = unsigned.slice(radix.length);
    const significant = digits.replace(/^0+/, '');
    // At most 1024 significant binary digits fit in any base.
    if (significant.length > 1024) return false;
    const magnitude = BigInt(significant ? radix + significant : '0');
    return negative ? magnitude <= 2n ** 1023n : magnitude < 2n ** 1024n;
  }
  return (
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text))
  );
}

export function listConstantFits(type: string, text: string): boolean {
  if (!text || type === 'list<text>') return true;
  const lines = text.split(/\r\n|[\r\n]/);
  if (lines.at(-1) === '') lines.pop();
  switch (type) {
    case 'list<bytes>':
      return lines.every(line => isPairedHex(line.replace(/[ \t]/g, '')));
    case 'list<number>':
      return lines.every(line => numberConstantFits(line, 'number'));
    case 'list<bool>':
      return lines.every(line => line === 'true' || line === 'false');
    default:
      return false;
  }
}

export function isPairedHex(value: string): boolean {
  return value.length % 2 === 0 && !/[^0-9a-f]/i.test(value);
}
