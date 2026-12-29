// 订阅文本/本地配置的容器解包：TVBox 2423...2324 Hex AES-128-CBC、`**` Base64、gzip/zlib。
// 与官方 iOS ConfigDecoder 的处理范围保持一致；只做数据解码，不执行任何脚本。
import * as pakoModule from '../../modules/marco-quickjs/ios/script-assets/pako.min.js';

type PakoLike = { ungzip?: (input: Uint8Array) => Uint8Array; inflate?: (input: Uint8Array) => Uint8Array; default?: PakoLike };
const pako = (pakoModule as PakoLike);

function gunzipBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 2) return bytes;
  try {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const out = (pako.ungzip ?? pako.default?.ungzip)?.(bytes);
      if (out) return out;
    }
    if (bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda)) {
      const out = (pako.inflate ?? pako.default?.inflate)?.(bytes);
      if (out) return out;
    }
  } catch {
    // 不是有效的 gzip/zlib 数据时保持原样。
  }
  return bytes;
}

const S_BOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);

const INV_S_BOX = new Uint8Array([
  0x52,0x09,0x6a,0xd5,0x30,0x36,0xa5,0x38,0xbf,0x40,0xa3,0x9e,0x81,0xf3,0xd7,0xfb,
  0x7c,0xe3,0x39,0x82,0x9b,0x2f,0xff,0x87,0x34,0x8e,0x43,0x44,0xc4,0xde,0xe9,0xcb,
  0x54,0x7b,0x94,0x32,0xa6,0xc2,0x23,0x3d,0xee,0x4c,0x95,0x0b,0x42,0xfa,0xc3,0x4e,
  0x08,0x2e,0xa1,0x66,0x28,0xd9,0x24,0xb2,0x76,0x5b,0xa2,0x49,0x6d,0x8b,0xd1,0x25,
  0x72,0xf8,0xf6,0x64,0x86,0x68,0x98,0x16,0xd4,0xa4,0x5c,0xcc,0x5d,0x65,0xb6,0x92,
  0x6c,0x70,0x48,0x50,0xfd,0xed,0xb9,0xda,0x5e,0x15,0x46,0x57,0xa7,0x8d,0x9d,0x84,
  0x90,0xd8,0xab,0x00,0x8c,0xbc,0xd3,0x0a,0xf7,0xe4,0x58,0x05,0xb8,0xb3,0x45,0x06,
  0xd0,0x2c,0x1e,0x8f,0xca,0x3f,0x0f,0x02,0xc1,0xaf,0xbd,0x03,0x01,0x13,0x8a,0x6b,
  0x3a,0x91,0x11,0x41,0x4f,0x67,0xdc,0xea,0x97,0xf2,0xcf,0xce,0xf0,0xb4,0xe6,0x73,
  0x96,0xac,0x74,0x22,0xe7,0xad,0x35,0x85,0xe2,0xf9,0x37,0xe8,0x1c,0x75,0xdf,0x6e,
  0x47,0xf1,0x1a,0x71,0x1d,0x29,0xc5,0x89,0x6f,0xb7,0x62,0x0e,0xaa,0x18,0xbe,0x1b,
  0xfc,0x56,0x3e,0x4b,0xc6,0xd2,0x79,0x20,0x9a,0xdb,0xc0,0xfe,0x78,0xcd,0x5a,0xf4,
  0x1f,0xdd,0xa8,0x33,0x88,0x07,0xc7,0x31,0xb1,0x12,0x10,0x59,0x27,0x80,0xec,0x5f,
  0x60,0x51,0x7f,0xa9,0x19,0xb5,0x4a,0x0d,0x2d,0xe5,0x7a,0x9f,0x93,0xc9,0x9c,0xef,
  0xa0,0xe0,0x3b,0x4d,0xae,0x2a,0xf5,0xb0,0xc8,0xeb,0xbb,0x3c,0x83,0x53,0x99,0x61,
  0x17,0x2b,0x04,0x7e,0xba,0x77,0xd6,0x26,0xe1,0x69,0x14,0x63,0x55,0x21,0x0c,0x7d,
]);

const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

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

function keyExpansion(key: Uint8Array): Uint8Array {
  const w = new Uint8Array(176);
  w.set(key.subarray(0, 16));
  const temp = new Uint8Array(4);
  let generated = 16;
  let rcon = 1;
  while (generated < 176) {
    for (let i = 0; i < 4; i += 1) temp[i] = w[generated - 4 + i];
    if (generated % 16 === 0) {
      const k = temp[0];
      temp[0] = S_BOX[temp[1]] ^ RCON[rcon];
      rcon += 1;
      temp[1] = S_BOX[temp[2]];
      temp[2] = S_BOX[temp[3]];
      temp[3] = S_BOX[k];
    }
    for (let i = 0; i < 4; i += 1) {
      w[generated] = w[generated - 16] ^ temp[i];
      generated += 1;
    }
  }
  return w;
}

function decryptBlock(input: Uint8Array, w: Uint8Array): Uint8Array {
  const s = Uint8Array.from(input);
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
  const invSubBytes = () => { for (let i = 0; i < 16; i += 1) s[i] = INV_S_BOX[s[i]]; };
  const invMixColumns = () => {
    for (let c = 0; c < 4; c += 1) {
      const i = c * 4;
      const s0 = s[i], s1 = s[i + 1], s2 = s[i + 2], s3 = s[i + 3];
      s[i] = gfMul(s0, 0x0e) ^ gfMul(s1, 0x0b) ^ gfMul(s2, 0x0d) ^ gfMul(s3, 0x09);
      s[i + 1] = gfMul(s0, 0x09) ^ gfMul(s1, 0x0e) ^ gfMul(s2, 0x0b) ^ gfMul(s3, 0x0d);
      s[i + 2] = gfMul(s0, 0x0d) ^ gfMul(s1, 0x09) ^ gfMul(s2, 0x0e) ^ gfMul(s3, 0x0b);
      s[i + 3] = gfMul(s0, 0x0b) ^ gfMul(s1, 0x0d) ^ gfMul(s2, 0x09) ^ gfMul(s3, 0x0e);
    }
  };
  addRoundKey(10);
  for (let round = 9; round >= 1; round -= 1) {
    invShiftRows(); invSubBytes(); addRoundKey(round); invMixColumns();
  }
  invShiftRows(); invSubBytes(); addRoundKey(0);
  return s;
}

export function aes128CbcDecrypt(cipher: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array | null {
  if (!cipher.length || cipher.length % 16 !== 0 || key.length !== 16 || iv.length !== 16) return null;
  const roundKeys = keyExpansion(key);
  const out = new Uint8Array(cipher.length);
  let prev = iv;
  for (let offset = 0; offset < cipher.length; offset += 16) {
    const block = cipher.slice(offset, offset + 16);
    const decrypted = decryptBlock(block, roundKeys);
    for (let i = 0; i < 16; i += 1) out[offset + i] = decrypted[i] ^ prev[i];
    prev = block;
  }
  const padLen = out[out.length - 1];
  if (padLen >= 1 && padLen <= 16 && padLen <= out.length) {
    let valid = true;
    for (let i = out.length - padLen; i < out.length; i += 1) if (out[i] !== padLen) valid = false;
    if (valid) return out.slice(0, out.length - padLen);
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const value = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(value)) return null;
    out[i] = value;
  }
  return out;
}

function padBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(16).fill(0x30);
  out.set(bytes.subarray(0, 16));
  return out;
}

/** TVBox `2423...2324`（即 "$#...#$"）十六进制 AES-128-CBC 订阅载荷。 */
export function tryDecryptTvBoxHexAes(input: string): string | null {
  const lower = input.replace(/\s+/g, '').toLowerCase();
  if (lower.length < 36 || lower.length % 2 !== 0 || !lower.startsWith('2423')) return null;
  let keyEnd = -1;
  for (let i = 4; i + 4 <= lower.length; i += 1) {
    if (lower.slice(i, i + 4) === '2324' && i % 2 === 0) { keyEnd = i; break; }
  }
  if (keyEnd < 4 || lower.length <= keyEnd + 4 + 26) return null;
  const keyHex = lower.slice(4, keyEnd);
  const ivHex = lower.slice(lower.length - 26);
  const cipherHex = lower.slice(keyEnd + 4, lower.length - 26);
  const keyRaw = hexToBytes(keyHex);
  const ivRaw = hexToBytes(ivHex);
  const cipher = hexToBytes(cipherHex);
  if (!keyRaw || !ivRaw || !cipher) return null;
  const decoder = new TextDecoder();
  const key = padBytes(new TextEncoder().encode(decoder.decode(keyRaw).trim()));
  const iv = padBytes(new TextEncoder().encode(decoder.decode(ivRaw).trim()));
  const plain = aes128CbcDecrypt(cipher, key, iv);
  if (plain === null) return null;
  const text = decoder.decode(plain).trim();
  if (text.startsWith('{') || text.startsWith('[')) return text;
  const open = text.search(/[{[]/);
  return open >= 0 ? text.slice(open) : text;
}

function bytesToHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
}

function base64ToBytes(input: string): Uint8Array | null {
  const cleaned = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const match = /^[A-Za-z0-9+/]+={0,2}/.exec(cleaned);
  if (!match || match[0].replace(/=+$/, '').length < 8) return null;
  let text = match[0];
  while (text.length % 4 !== 0) text += '=';
  try {
    // React Native 的 atob 可能不存在，使用手动解码。
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const out: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const ch of text.replace(/=+$/, '')) {
      const v = alphabet.indexOf(ch);
      if (v < 0) return null;
      buffer = (buffer << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buffer >> bits) & 0xff); }
    }
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

function looksLikeConfig(text: string): boolean {
  const s = text.trim();
  return s.startsWith('{') || s.startsWith('[') || s.startsWith('//') ||
    s.startsWith('#EXTM3U') || s.includes('"sites"') || s.includes('"urls"') ||
    s.includes('"storeHouse"') || s.includes('"depots"') || /^<(?:\?xml\b|rss\b)/i.test(s);
}

/** 解包 Base64（可能再套 gzip/zlib）文本，若是订阅/配置文本则返回。 */
export function tryDecodeBase64Config(input: string): string | null {
  let candidate = input.trim();
  const dataRange = candidate.toLowerCase().indexOf('base64,');
  if (dataRange >= 0) candidate = candidate.slice(dataRange + 7).trim();
  const bytes = base64ToBytes(candidate);
  if (!bytes) return null;
  const inflated = gunzipBytes(bytes);
  let text: string;
  try { text = new TextDecoder().decode(inflated).trim().replace(/^\uFEFF/, ''); } catch { return null; }
  return looksLikeConfig(text) ? text : null;
}

/**
 * 文本级解包（与官方 unpackConfigText 一致）：
 * `**` 尾部 Base64、2423...2324 Hex AES、字面量 `$#...#$`、data URI / 纯 Base64。
 * 返回原文本表示无需进一步解码。
 */
export function unpackConfigText(raw: string): string {
  let s = raw.replace(/^\uFEFF/, '').trim();
  if (!s) return s;
  if (s.startsWith('{') || s.startsWith('[') || s.startsWith('//') || /^<(?:\?xml\b|rss\b)/i.test(s)) return s;
  const stars = s.lastIndexOf('**');
  if (stars >= 0) {
    const decoded = tryDecodeBase64Config(s.slice(stars + 2));
    if (decoded) return decoded;
  }
  const compact = s.replace(/\s+/g, '');
  if (/^[0-9a-f]+$/i.test(compact) && compact.toLowerCase().startsWith('2423')) {
    const decrypted = tryDecryptTvBoxHexAes(compact);
    if (decrypted) return unpackConfigText(decrypted);
  }
  if (s.startsWith('$#') && s.includes('#$')) {
    const decrypted = tryDecryptTvBoxHexAes(bytesToHex(s));
    if (decrypted) return unpackConfigText(decrypted);
  }
  if (!s.startsWith('{') && !s.startsWith('[') && !s.startsWith('<')) {
    const prefix = /^base64:\/\//i.exec(s);
    const decoded = tryDecodeBase64Config(prefix ? s.slice(prefix[0].length) : s);
    if (decoded) return decoded;
  }
  return s;
}

export function gunzipIfNeeded(bytes: Uint8Array): Uint8Array {
  return gunzipBytes(bytes);
}
