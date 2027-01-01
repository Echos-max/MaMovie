// Port of MarcoMovie iOS ConfigDecoder: decodes binary, gzipped, compressed,
// Base64, steganographic and hex-AES TVBox configuration documents without
// any native helper. Pure TypeScript so it runs in the app JS runtime.

const S_BOX = [
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
];

const INV_S_BOX = [
  0x52, 0x09, 0x6a, 0xd5, 0x30, 0x36, 0xa5, 0x38, 0xbf, 0x40, 0xa3, 0x9e, 0x81, 0xf3, 0xd7, 0xfb,
  0x7c, 0xe3, 0x39, 0x82, 0x9b, 0x2f, 0xff, 0x87, 0x34, 0x8e, 0x43, 0x44, 0xc4, 0xde, 0xe9, 0xcb,
  0x54, 0x7b, 0x94, 0x32, 0xa6, 0xc2, 0x23, 0x3d, 0xee, 0x4c, 0x95, 0x0b, 0x42, 0xfa, 0xc3, 0x4e,
  0x08, 0x2e, 0xa1, 0x66, 0x28, 0xd9, 0x24, 0xb2, 0x76, 0x5b, 0xa2, 0x49, 0x6d, 0x8b, 0xd1, 0x25,
  0x72, 0xf8, 0xf6, 0x64, 0x86, 0x68, 0x98, 0x16, 0xd4, 0xa4, 0x5c, 0xcc, 0x5d, 0x65, 0xb6, 0x92,
  0x6c, 0x70, 0x48, 0x50, 0xfd, 0xed, 0xb9, 0xda, 0x5e, 0x15, 0x46, 0x57, 0xa7, 0x8d, 0x9d, 0x84,
  0x90, 0xd8, 0xab, 0x00, 0x8c, 0xbc, 0xd3, 0x0a, 0xf7, 0xe4, 0x58, 0x05, 0xb8, 0xb3, 0x45, 0x06,
  0xd0, 0x2c, 0x1e, 0x8f, 0xca, 0x3f, 0x0f, 0x02, 0xc1, 0xaf, 0xbd, 0x03, 0x01, 0x13, 0x8a, 0x6b,
  0x3a, 0x91, 0x11, 0x41, 0x4f, 0x67, 0xdc, 0xea, 0x97, 0xf2, 0xcf, 0xce, 0xf0, 0xb4, 0xe6, 0x73,
  0x96, 0xac, 0x74, 0x22, 0xe7, 0xad, 0x35, 0x85, 0xe2, 0xf9, 0x37, 0xe8, 0x1c, 0x75, 0xdf, 0x6e,
  0x47, 0xf1, 0x1a, 0x71, 0x1d, 0x29, 0xc5, 0x89, 0x6f, 0xb7, 0x62, 0x0e, 0xaa, 0x18, 0xbe, 0x1b,
  0xfc, 0x56, 0x3e, 0x4b, 0xc6, 0xd2, 0x79, 0x20, 0x9a, 0xdb, 0xc0, 0xfe, 0x78, 0xcd, 0x5a, 0xf4,
  0x1f, 0xdd, 0xa8, 0x33, 0x88, 0x07, 0xc7, 0x31, 0xb1, 0x12, 0x10, 0x59, 0x27, 0x80, 0xec, 0x5f,
  0x60, 0x51, 0x7f, 0xa9, 0x19, 0xb5, 0x4a, 0x0d, 0x2d, 0xe5, 0x7a, 0x9f, 0x93, 0xc9, 0x9c, 0xef,
  0xa0, 0xe0, 0x3b, 0x4d, 0xae, 0x2a, 0xf5, 0xb0, 0xc8, 0xeb, 0xbb, 0x3c, 0x83, 0x53, 0x99, 0x61,
  0x17, 0x2b, 0x04, 0x7e, 0xba, 0x77, 0xd6, 0x26, 0xe1, 0x69, 0x14, 0x63, 0x55, 0x21, 0x0c, 0x7d,
];

const R_CON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function gfMul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i += 1) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0x1b;
    bb >>= 1;
  }
  return p;
}

function aesKeyExpansion(key: number[]): number[] {
  const w = new Array<number>(176).fill(0);
  for (let i = 0; i < 16; i += 1) w[i] = key[i];
  let generated = 16;
  let rcon = 1;
  while (generated < 176) {
    let t0 = w[generated - 4];
    let t1 = w[generated - 3];
    let t2 = w[generated - 2];
    let t3 = w[generated - 1];
    if (generated % 16 === 0) {
      const first = t0;
      t0 = S_BOX[t1] ^ R_CON[rcon];
      rcon += 1;
      t1 = S_BOX[t2];
      t2 = S_BOX[t3];
      t3 = S_BOX[first];
    }
    w[generated] = w[generated - 16] ^ t0;
    w[generated + 1] = w[generated - 15] ^ t1;
    w[generated + 2] = w[generated - 14] ^ t2;
    w[generated + 3] = w[generated - 13] ^ t3;
    generated += 4;
  }
  return w;
}

function aesDecryptBlock(input: number[], w: number[]): number[] {
  const s = input.slice();
  const addRoundKey = (round: number) => {
    const base = round * 16;
    for (let i = 0; i < 16; i += 1) s[i] ^= w[base + i];
  };
  const invShiftRows = () => {
    let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
  };
  const invSubBytes = () => {
    for (let i = 0; i < 16; i += 1) s[i] = INV_S_BOX[s[i]];
  };
  const invMixColumns = () => {
    for (let c = 0; c < 4; c += 1) {
      const i = c * 4;
      const s0 = s[i]; const s1 = s[i + 1]; const s2 = s[i + 2]; const s3 = s[i + 3];
      s[i] = gfMul(s0, 0x0e) ^ gfMul(s1, 0x0b) ^ gfMul(s2, 0x0d) ^ gfMul(s3, 0x09);
      s[i + 1] = gfMul(s0, 0x09) ^ gfMul(s1, 0x0e) ^ gfMul(s2, 0x0b) ^ gfMul(s3, 0x0d);
      s[i + 2] = gfMul(s0, 0x0d) ^ gfMul(s1, 0x09) ^ gfMul(s2, 0x0e) ^ gfMul(s3, 0x0b);
      s[i + 3] = gfMul(s0, 0x0b) ^ gfMul(s1, 0x0d) ^ gfMul(s2, 0x09) ^ gfMul(s3, 0x0e);
    }
  };
  addRoundKey(10);
  for (let round = 9; round >= 1; round -= 1) {
    invShiftRows();
    invSubBytes();
    addRoundKey(round);
    invMixColumns();
  }
  invShiftRows();
  invSubBytes();
  addRoundKey(0);
  return s;
}

export function aes128CbcDecrypt(cipher: number[], key: number[], iv: number[]): number[] | null {
  if (!cipher.length || cipher.length % 16 !== 0 || key.length !== 16 || iv.length !== 16) return null;
  const roundKeys = aesKeyExpansion(key);
  const out = new Array<number>(cipher.length).fill(0);
  let previous = iv.slice();
  for (let offset = 0; offset < cipher.length; offset += 16) {
    const block = cipher.slice(offset, offset + 16);
    const decrypted = aesDecryptBlock(block, roundKeys);
    for (let i = 0; i < 16; i += 1) out[offset + i] = decrypted[i] ^ previous[i];
    previous = block;
  }
  const pad = out[out.length - 1];
  if (pad >= 1 && pad <= 16 && pad <= out.length) {
    let valid = true;
    for (let i = out.length - pad; i < out.length; i += 1) if (out[i] !== pad) { valid = false; break; }
    if (valid) return out.slice(0, out.length - pad);
  }
  return out;
}

// ---- Raw DEFLATE (RFC 1951) inflater -------------------------------------

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

type Huffman = { tables: Map<number, number>[]; maxBits: number };

function buildHuffman(lengths: number[]): Huffman {
  let maxBits = 0;
  for (const length of lengths) if (length > maxBits) maxBits = length;
  const counts = new Array<number>(maxBits + 1).fill(0);
  for (const length of lengths) if (length) counts[length] += 1;
  const next = new Array<number>(maxBits + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= maxBits; bits += 1) {
    code = (code + counts[bits - 1]) << 1;
    next[bits] = code;
  }
  const tables: Map<number, number>[] = Array.from({ length: maxBits + 1 }, () => new Map<number, number>());
  for (let symbol = 0; symbol < lengths.length; symbol += 1) {
    const length = lengths[symbol];
    if (!length) continue;
    tables[length].set(next[length], symbol);
    next[length] += 1;
  }
  return { tables, maxBits };
}

export function inflateRaw(data: Uint8Array, limit = 8 * 1024 * 1024): Uint8Array {
  let position = 0;
  let bitBuffer = 0;
  let bitCount = 0;
  let output = new Uint8Array(Math.min(limit, Math.max(256, data.length * 4)));
  let outputLength = 0;

  const ensure = (extra: number) => {
    if (outputLength + extra > limit) throw new Error('解压内容超过大小限制。');
    if (outputLength + extra <= output.length) return;
    let capacity = output.length;
    while (capacity < outputLength + extra) capacity *= 2;
    const next = new Uint8Array(Math.min(capacity, limit));
    next.set(output.subarray(0, outputLength));
    output = next;
  };
  const readBits = (count: number): number => {
    while (bitCount < count) {
      if (position >= data.length) throw new Error('deflate: unexpected end');
      bitBuffer |= data[position] << bitCount;
      position += 1;
      bitCount += 8;
    }
    const value = bitBuffer & ((1 << count) - 1);
    bitBuffer >>>= count;
    bitCount -= count;
    return value;
  };
  const decodeSymbol = (table: Huffman): number => {
    let code = 0;
    for (let length = 1; length <= table.maxBits; length += 1) {
      code = (code << 1) | readBits(1);
      const symbol = table.tables[length].get(code);
      if (symbol !== undefined) return symbol;
    }
    throw new Error('deflate: invalid code');
  };

  const fixedLiteralLengths = new Array<number>(288).fill(0).map((_, index) =>
    index < 144 ? 8 : index < 256 ? 9 : index < 280 ? 7 : 8);
  const fixedLiteralTable = buildHuffman(fixedLiteralLengths);
  const fixedDistanceTable = buildHuffman(new Array<number>(32).fill(5));

  let final = 0;
  while (!final) {
    final = readBits(1);
    const type = readBits(2);
    let literalTable: Huffman;
    let distanceTable: Huffman;
    if (type === 0) {
      bitBuffer = 0;
      bitCount = 0;
      if (position + 4 > data.length) throw new Error('deflate: truncated stored block');
      const length = data[position] | (data[position + 1] << 8);
      const complement = data[position + 2] | (data[position + 3] << 8);
      if ((length ^ 0xffff) !== complement) throw new Error('deflate: stored length mismatch');
      position += 4;
      if (position + length > data.length) throw new Error('deflate: truncated stored data');
      ensure(length);
      output.set(data.subarray(position, position + length), outputLength);
      outputLength += length;
      position += length;
      continue;
    }
    if (type === 1) {
      literalTable = fixedLiteralTable;
      distanceTable = fixedDistanceTable;
    } else if (type === 2) {
      const literalCount = readBits(5) + 257;
      const distanceCount = readBits(5) + 1;
      const codeLengthCount = readBits(4) + 4;
      const codeLengths = new Array<number>(19).fill(0);
      for (let i = 0; i < codeLengthCount; i += 1) codeLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
      const codeLengthTable = buildHuffman(codeLengths);
      const lengths: number[] = [];
      const total = literalCount + distanceCount;
      while (lengths.length < total) {
        const symbol = decodeSymbol(codeLengthTable);
        if (symbol < 16) lengths.push(symbol);
        else if (symbol === 16) {
          if (!lengths.length) throw new Error('deflate: repeat without previous length');
          const previous = lengths[lengths.length - 1];
          const repeat = readBits(2) + 3;
          for (let i = 0; i < repeat; i += 1) lengths.push(previous);
        } else if (symbol === 17) {
          const repeat = readBits(3) + 3;
          for (let i = 0; i < repeat; i += 1) lengths.push(0);
        } else {
          const repeat = readBits(7) + 11;
          for (let i = 0; i < repeat; i += 1) lengths.push(0);
        }
      }
      if (lengths.length !== total) throw new Error('deflate: code lengths overflow');
      literalTable = buildHuffman(lengths.slice(0, literalCount));
      distanceTable = buildHuffman(lengths.slice(literalCount));
    } else {
      throw new Error('deflate: reserved block type');
    }

    for (;;) {
      const symbol = decodeSymbol(literalTable);
      if (symbol < 256) {
        ensure(1);
        output[outputLength] = symbol;
        outputLength += 1;
      } else if (symbol === 256) {
        break;
      } else {
        const lengthIndex = symbol - 257;
        if (lengthIndex >= LENGTH_BASE.length) throw new Error('deflate: invalid length code');
        const length = LENGTH_BASE[lengthIndex] + (LENGTH_EXTRA[lengthIndex] ? readBits(LENGTH_EXTRA[lengthIndex]) : 0);
        const distanceSymbol = decodeSymbol(distanceTable);
        if (distanceSymbol >= DIST_BASE.length) throw new Error('deflate: invalid distance code');
        const distance = DIST_BASE[distanceSymbol] + (DIST_EXTRA[distanceSymbol] ? readBits(DIST_EXTRA[distanceSymbol]) : 0);
        if (distance > outputLength) throw new Error('deflate: distance exceeds output');
        ensure(length);
        for (let i = 0; i < length; i += 1) {
          output[outputLength + i] = output[outputLength + i - distance];
        }
        outputLength += length;
      }
    }
  }
  return output.slice(0, outputLength);
}

/** Decompresses GZIP (`1F 8B 08`) or ZLIB (`78 xx`) wrappers; returns input unchanged when not wrapped. */
export function gunzipIfNeeded(data: Uint8Array): Uint8Array {
  const bytes = data;
  if (bytes.length >= 18 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) {
    const flags = bytes[3];
    let index = 10;
    if (flags & 0x04) {
      if (index + 2 > bytes.length) return bytes;
      const extraLength = bytes[index] | (bytes[index + 1] << 8);
      index += 2 + extraLength;
    }
    if (flags & 0x08) {
      while (index < bytes.length && bytes[index] !== 0) index += 1;
      index += 1;
    }
    if (flags & 0x10) {
      while (index < bytes.length && bytes[index] !== 0) index += 1;
      index += 1;
    }
    if (flags & 0x02) index += 2;
    if (index < bytes.length - 8) {
      try { return inflateRaw(bytes.subarray(index, bytes.length - 8)); } catch { return bytes; }
    }
    return bytes;
  }
  if (
    bytes.length >= 6 && bytes[0] === 0x78 &&
    (bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda) &&
    (((bytes[0] << 8) | bytes[1]) % 31 === 0)
  ) {
    const headerLength = (bytes[1] & 0x20) ? 6 : 2;
    if (bytes.length > headerLength + 4) {
      try { return inflateRaw(bytes.subarray(headerLength, bytes.length - 4)); } catch { return bytes; }
    }
  }
  return bytes;
}

// ---- Text decoding --------------------------------------------------------

export function isZipBundle(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b &&
    (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07) && (data[3] === 0x04 || data[3] === 0x06 || data[3] === 0x08);
}

function decodeUtf8Strict(bytes: Uint8Array): string {
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 1) {
    encoded += `%${bytes[index].toString(16).padStart(2, '0')}`;
  }
  return decodeURIComponent(encoded);
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  let text = '';
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    const unit = littleEndian
      ? bytes[index] | (bytes[index + 1] << 8)
      : (bytes[index] << 8) | bytes[index + 1];
    text += String.fromCharCode(unit);
  }
  return text;
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function decodeWithLabel(bytes: Uint8Array, label: string): string | null {
  const normalized = label.trim().toLowerCase().replace(/[-_]/g, '');
  if (!normalized) return null;
  if (normalized === 'utf8' || normalized === 'unicode11utf8') {
    try { return stripBom(decodeUtf8Strict(bytes)); } catch { return null; }
  }
  const candidate = /^(?:gbk|gb2312|gb18030|cp936|ms936|windows936)$/.test(normalized) ? 'gb18030'
    : /^(?:big5|big5hkscs|cp950|windows950)$/.test(normalized) ? 'big5'
      : /^(?:latin1|iso88591|windows1252|ascii)$/.test(normalized) ? 'iso-8859-1'
        : /^(?:utf16le|ucs2)$/.test(normalized) ? 'utf-16le'
          : /^utf16be$/.test(normalized) ? 'utf-16be' : null;
  if (!candidate) return null;
  const TextDecoderCtor = (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder;
  if (!TextDecoderCtor) return null;
  try { return stripBom(new TextDecoderCtor(candidate).decode(bytes)); } catch { return null; }
}

/** Decodes UTF-8 (with optional BOM), UTF-16LE/BE, or a declared charset into text. */
export function decodeTextDocument(rawData: Uint8Array, preferredEncoding?: string | null): string {
  const data = gunzipIfNeeded(rawData);
  if (!data.length) return '';
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return decodeUtf16(data.subarray(2), true);
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return decodeUtf16(data.subarray(2), false);
  if (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    return stripBom(decodeUtf8Strict(data.subarray(3)));
  }
  if (preferredEncoding) {
    const decoded = decodeWithLabel(data, preferredEncoding);
    if (decoded !== null) return decoded;
  }
  try { return stripBom(decodeUtf8Strict(data)); } catch { /* fall through */ }
  const decodedGbk = decodeWithLabel(data, 'gb18030');
  if (decodedGbk !== null && !decodedGbk.includes('\uFFFD')) return decodedGbk;
  const decodedBig5 = decodeWithLabel(data, 'big5');
  if (decodedBig5 !== null && !decodedBig5.includes('\uFFFD')) return decodedBig5;
  let fallback = '';
  for (let index = 0; index < data.length; index += 1) fallback += String.fromCharCode(data[index]);
  return fallback;
}

// ---- Base64 / AES / script sniffing ---------------------------------------

function decodeBase64Bytes(input: string): Uint8Array | null {
  const cleaned = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const body = cleaned.replace(/=+$/, '');
  if (body.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of body) {
    const value = alphabet.indexOf(character);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Decodes a Base64 (optionally URL-safe, whitespace separated or gzip-wrapped)
 * JSON / TVBox configuration payload. Returns the decoded text or null.
 */
export function tryDecodeBase64Json(input: string): string | null {
  const cleaned = input.replace(/\s+/g, '');
  if (cleaned.length < 8) return null;
  const prefix = /^[A-Za-z0-9+/_-]+/.exec(cleaned)?.[0] ?? '';
  if (prefix.length < 8) return null;
  let candidate = prefix.replace(/-/g, '+').replace(/_/g, '/');
  while (candidate.length % 4 !== 0) candidate += '=';
  const raw = decodeBase64Bytes(candidate);
  if (!raw) return null;
  let text = decodeTextDocument(raw).trim();
  if (text.startsWith('\uFEFF')) {
    text = text.slice(1).trim();
  }
  const structured = text.startsWith('{') || text.startsWith('[') ||
    text.includes('"sites"') || text.includes('"urls"') || text.includes('"storeHouse"') ||
    text.includes('"depots"');
  return structured ? text : null;
}

function hexToBytes(hex: string): number[] | null {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/.test(hex)) return null;
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function padRightBytes(source: number[], length: number, padByte: number): number[] {
  const out = new Array<number>(length).fill(padByte);
  for (let i = 0; i < Math.min(source.length, length); i += 1) out[i] = source[i];
  return out;
}

function bytesToHex(bytes: number[]): string {
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Decrypts the TVBox `2423...#$2324` hex AES-128-CBC configuration payload. */
export function tryDecryptTvBoxHexAes(hexInput: string): string | null {
  const lower = hexInput.replace(/\s+/g, '').toLowerCase();
  if (lower.length < 36 || lower.length % 2 !== 0) return null;
  if (!lower.startsWith('2423')) return null;
  let keyEnd = -1;
  for (let i = 4; i + 4 <= lower.length; i += 1) {
    if (lower.startsWith('2324', i)) {
      if (i % 2 === 0) { keyEnd = i; break; }
    }
  }
  if (keyEnd < 4 || lower.length <= keyEnd + 4 + 26) return null;
  const keyHex = lower.slice(4, keyEnd);
  const ivHex = lower.slice(lower.length - 26);
  const cipherHex = lower.slice(keyEnd + 4, lower.length - 26);
  const keyRaw = hexToBytes(keyHex);
  const ivRaw = hexToBytes(ivHex);
  const cipherBytes = hexToBytes(cipherHex);
  if (!keyRaw || !ivRaw || !cipherBytes || cipherBytes.length % 16 !== 0) return null;
  const keyStr = decodeUtf8Loose(keyRaw).trim();
  const ivStr = decodeUtf8Loose(ivRaw).trim();
  const utf8 = (text: string) => Array.from(new TextEncoder().encode(text));
  const keyBytes = padRightBytes(utf8(keyStr), 16, 0x30);
  const ivBytes = padRightBytes(utf8(ivStr), 16, 0x30);
  const plain = aes128CbcDecrypt(cipherBytes, keyBytes, ivBytes);
  if (!plain) return null;
  const text = decodeUtf8Loose(plain).trim();
  if (text.startsWith('#EXTM3U') || text.includes('#EXTINF:') || text.includes(',#genre#')) return text;
  if (text.startsWith('{') || text.startsWith('[')) return text;
  const brace = text.indexOf('{');
  if (brace >= 0) return text.slice(brace);
  const bracket = text.indexOf('[');
  if (bracket >= 0) return text.slice(bracket);
  return text;
}

function decodeUtf8Loose(bytes: number[] | Uint8Array): string {
  try { return decodeUtf8Strict(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); } catch {
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
  }
}

function decodeBase64Text(value: string): string | null {
  const bytes = decodeBase64Bytes(value);
  if (!bytes) return null;
  try {
    return decodeTextDocument(bytes);
  } catch {
    return null;
  }
}

// Lightweight lexical sniffing; not a full parser. Mirrors the categories the
// reference JsSourceSyntax detects: Spider exports, DRPY rules, Python Spiders.
export function inspectScript(source: string) {
  const text = source.replace(/^\uFEFF/, '');
  const head = text.trimStart();
  const looksJson = head.startsWith('{') || head.startsWith('[');
  if (looksJson) return { isModule: false, hasSpiderExports: false, hasRuleDeclaration: false, hasPythonSpider: false, hasDrpyRule: false };
  // Strip comments and string literals so example text cannot select a host.
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\r\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  const isModule = /(?:^|[\n;])\s*(?:import\s+(?:type\s+)?(?:[\w*${}\s,]+\s+from\s+)?["']|export\s+(?:default|const|let|var|function|class|async|\{|\*))/.test(stripped) ||
    /(?:^|[\n;])\s*import\s*\(/.test(stripped);
  const hasCommonJsExports = /\bmodule\.exports\b|\bexports\.[A-Za-z_$]/.test(stripped);
  const hasPythonSpider = /(?:^|\n)\s*class\s+Spider\s*[:(]/.test(stripped) ||
    /(?:^|\n)\s*def\s+(?:homeContent|searchContent|categoryContent|playerContent)\s*\(/.test(stripped) ||
    (/(?:^|\n)\s*(?:import\s+requests|from\s+base\.spider\s+import)/.test(stripped) && /\bdef\s+\w+\(/.test(stripped) && !/\bfunction\s+\w+\(/.test(stripped));
  const hasCatSpider = /\b__jsEvalReturn\b/.test(stripped) ||
    (/\bclass\s+Spider\b/.test(stripped) && !hasPythonSpider);
  const hasRuleDeclaration = /(?:^|\n)\s*(?:var|let|const)\s+rule\s*=/.test(stripped);
  const hasSpiderExports = isModule || hasCommonJsExports || hasCatSpider;
  return { isModule, hasSpiderExports, hasRuleDeclaration, hasPythonSpider,
    hasDrpyRule: hasRuleDeclaration && !hasSpiderExports };
}

export function looksLikeScript(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  const syntax = inspectScript(trimmed);
  return syntax.hasSpiderExports || syntax.hasDrpyRule || syntax.hasPythonSpider;
}

export function looksLikePythonScript(raw: string): boolean {
  return inspectScript(raw).hasPythonSpider;
}

export function looksLikeDrpyRule(raw: string): boolean {
  return inspectScript(raw).hasDrpyRule;
}

/**
 * Unpacks obfuscated or encrypted config text: `**` Base64 markers, TVBox
 * `2423...2324` hex AES-128-CBC, literal `$#...#$`, `data:...;base64,` and
 * plain Base64. JSON-like and script text is returned unchanged.
 */
export function unpackConfigText(rawText: string): string {
  let text = rawText.trim();
  if (text.startsWith('\uFEFF')) text = text.slice(1).trim();
  if (!text) return '';
  if (looksLikeScript(text)) return text;
  if (text.startsWith('{') || text.startsWith('[')) return text;

  // 1. `**` + Base64 (last marker wins)
  const markerIndex = text.lastIndexOf('**');
  if (markerIndex >= 0) {
    const decoded = tryDecodeBase64Json(text.slice(markerIndex + 2).trim());
    if (decoded) return decoded;
  }
  // 2. TVBox hex AES-128-CBC (`2423...2324`)
  const compact = text.replace(/\s+/g, '');
  if (/^[0-9a-fA-F]+$/.test(compact) && compact.length >= 32 && compact.toLowerCase().startsWith('2423')) {
    const decrypted = tryDecryptTvBoxHexAes(compact);
    if (decrypted) return unpackConfigText(decrypted);
  }
  // 3. Literal `$#...#$` payload
  if (text.startsWith('$#') && text.includes('#$')) {
    const hex = bytesToHex(Array.from(new TextEncoder().encode(text)));
    const decrypted = tryDecryptTvBoxHexAes(hex);
    if (decrypted) return unpackConfigText(decrypted);
  }
  // 4. `data:...;base64,` or plain Base64
  let candidate = text;
  const dataIndex = candidate.indexOf('base64,');
  if (dataIndex >= 0) candidate = candidate.slice(dataIndex + 7).trim();
  if (!candidate.startsWith('{') && !candidate.startsWith('[') && !candidate.startsWith('<')) {
    const decoded = tryDecodeBase64Json(candidate);
    if (decoded) return decoded;
    const base64Prefix = /^base64:\/\/([A-Za-z0-9+/=_-]+)$/i.exec(candidate);
    if (base64Prefix) {
      const textDecoded = decodeBase64Text(base64Prefix[1]);
      if (textDecoded !== null) return textDecoded;
    }
  }
  return text;
}

/** Decodes binary / steganographic / gzipped / encrypted Base64 TVBox config bytes into text. */
export function decodeConfigDocument(rawData: Uint8Array): string {
  const data = gunzipIfNeeded(rawData);
  // 1. Steganographic image configs: last `**` marker followed by >= 16 Base64 bytes.
  if (data.length >= 18) {
    let marker = -1;
    for (let i = data.length - 2; i >= 0; i -= 1) {
      if (data[i] === 0x2a && data[i + 1] === 0x2a && data.length - (i + 2) >= 16) { marker = i + 2; break; }
    }
    if (marker >= 0) {
      let tail = '';
      for (let i = marker; i < data.length; i += 1) tail += String.fromCharCode(data[i]);
      const decoded = tryDecodeBase64Json(tail);
      if (decoded) return decoded;
    }
  }
  return unpackConfigText(decodeTextDocument(data));
}

/** Extracts a declared charset (`charset=...`) from an HTTP Content-Type header. */
export function charsetFromContentType(contentType: string | null | undefined): string | null {
  const match = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? '');
  return match ? match[1] : null;
}
