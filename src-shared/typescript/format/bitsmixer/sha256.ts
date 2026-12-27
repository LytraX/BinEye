/** SHA-256 round constants from FIPS 180-4. */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotate(word: number, bits: number): number {
  return (word >>> bits) | (word << (32 - bits));
}

/** One 64-byte block of `input`, at `offset`, into `hash` (FIPS 180-4, section 6.2.2) */
function compress(hash: Uint32Array, input: DataView, offset: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i++) w[i] = input.getUint32(offset + i * 4);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15];
    const y = w[i - 2];
    const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
    const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }

  let [a, b, c, d, e, f, g, h] = hash;
  for (let i = 0; i < 64; i++) {
    const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
    const choose = (e & f) ^ (~e & g);
    const t1 = h + sum1 + choose + K[i] + w[i];
    const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + sum0 + majority) | 0;
  }
  hash[0] += a;
  hash[1] += b;
  hash[2] += c;
  hash[3] += d;
  hash[4] += e;
  hash[5] += f;
  hash[6] += g;
  hash[7] += h;
}

/** A digest of bytes given a piece at a time, for a value too large to hold whole */
export class Sha256 {
  private readonly hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly block = new Uint8Array(64);
  private readonly view = new DataView(this.block.buffer);
  private readonly w = new Uint32Array(64);
  /** Bytes of `block` filled */
  private filled = 0;
  private size = 0;

  update(bytes: Uint8Array): this {
    this.size += bytes.length;
    let at = 0;
    if (this.filled) {
      const taken = Math.min(64 - this.filled, bytes.length);
      this.block.set(bytes.subarray(0, taken), this.filled);
      this.filled += taken;
      at = taken;
      if (this.filled < 64) return this;
      compress(this.hash, this.view, 0, this.w);
      this.filled = 0;
    }
    const whole = at + Math.floor((bytes.length - at) / 64) * 64;
    if (whole > at) {
      const input = new DataView(bytes.buffer, bytes.byteOffset + at, whole - at);
      for (let offset = 0; offset < whole - at; offset += 64)
        compress(this.hash, input, offset, this.w);
    }
    this.block.set(bytes.subarray(whole));
    this.filled = bytes.length - whole;
    return this;
  }

  /** The lowercase digest; the hasher takes nothing more after it */
  digest(): string {
    const { size } = this;
    const tail = new Uint8Array(this.filled < 56 ? 64 - this.filled : 128 - this.filled);
    tail[0] = 0x80;
    const length = new DataView(tail.buffer);
    length.setUint32(tail.length - 8, Math.floor(size / 0x20000000));
    length.setUint32(tail.length - 4, size * 8);
    this.update(tail);
    return Array.from(this.hash, n => n.toString(16).padStart(8, '0')).join('');
  }
}

type Digest = (bytes: Uint8Array) => string;

let digestOf: Digest = bytes => new Sha256().update(bytes).digest();

/** A host whose script runs slowly gives its own SHA-256 for `sha256`, before anything is hashed */
export function setHostSha256(digest: Digest): void {
  digestOf = digest;
}

/** The lowercase digest of a byte sequence, synchronously on every host. */
export function sha256(bytes: Uint8Array): string {
  return digestOf(bytes);
}
