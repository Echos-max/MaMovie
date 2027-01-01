import { inflateRaw, isZipBundle } from './config-decoder';

export const MAX_SUBSCRIPTION_ZIP_SIZE = 16 * 1024 * 1024;

type ZipMember = { flags: number; method: number; size: number; packed: number; local: number; name: Uint8Array; crc: number };

function memberPath(input: string) {
  if (!input || /^[\/]|[\\\x00-\x1f:#?]/.test(input)) return;
  const parts: string[] = [];
  for (const part of input.split('/')) {
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function readSubscriptionZip(bytes: Uint8Array, limit: number) {
  if (!isZipBundle(bytes)) return;
  const invalid = () => new Error('TVBox ZIP 目录无效或使用了不支持的压缩格式。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number) => view.getUint16(offset, true);
  const dword = (offset: number) => view.getUint32(offset, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557)) {
    if (dword(end) === 0x06054b50 && end + 22 + word(end + 20) === bytes.length) break;
    end--;
  }
  if (end < Math.max(0, bytes.length - 65557) || word(end + 4) || word(end + 6)) throw invalid();
  const count = word(end + 10);
  const start = dword(end + 16);
  if (count > 2048 || count !== word(end + 8) || start + dword(end + 12) !== end) throw invalid();
  const members = new Map<string, ZipMember>();
  let offset = start;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || dword(offset) !== 0x02014b50) throw invalid();
    const nameEnd = offset + 46 + word(offset + 28);
    const next = nameEnd + word(offset + 30) + word(offset + 32);
    if (next > end || word(offset + 34)) throw invalid();
    const name = bytes.subarray(offset + 46, nameEnd);
    if (name.length <= 512 && name[name.length - 1] !== 47) {
      let path: string | undefined;
      try { path = memberPath(decodeURIComponent(Array.from(name, byte => '%' + byte.toString(16).padStart(2,'0')).join(''))); }
      catch { /* Ignore filenames without UTF-8 encoding. */ }
      if (path) {
        if (members.has(path)) throw invalid();
        members.set(path, { name, flags: word(offset + 8), method: word(offset + 10), crc: dword(offset + 16),
          packed: dword(offset + 20), size: dword(offset + 24), local: dword(offset + 42) });
      }
    }
    offset = next;
  }
  const configs = [...members.keys()].filter(path => /(?:^|\/)config\.json$/i.test(path));
  const root = configs.filter(path => !path.includes('/'));
  const candidates = root.length ? root : configs;
  if (offset !== end || candidates.length !== 1) throw new Error('TVBox ZIP 中需要有唯一的 config.json。');
  const configPath = candidates[0];
  const directory = configPath.slice(0, configPath.lastIndexOf('/') + 1);
  const decoded = new Map<string, Uint8Array>();

  function read({ flags, method, size, packed, local, name, crc }: ZipMember, maxBytes: number) {
    if (flags & 1 || size > maxBytes || local + 30 > start || dword(local) !== 0x04034b50 ||
        word(local + 6) !== flags || word(local + 8) !== method || word(local + 26) !== name.length) throw invalid();
    const data = local + 30 + name.length + word(local + 28);
    if (data + packed > start || name.some((char, index) => bytes[local + 30 + index] !== char)) throw invalid();
    const input = bytes.subarray(data, data + packed);
    const content = method === 0 ? input : method === 8 ? inflateRaw(input, size) : null;
    if (!content || content.length !== size) throw invalid();
    let checksum = -1;
    for (const byte of content) {
      checksum ^= byte;
      for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
    }
    if ((~checksum >>> 0) !== crc) throw invalid();
    return content;
  }

  return {
    config: read(members.get(configPath)!, limit),
    paths: [...members.keys()],
    readPath(path: string, maxBytes: number) {
      const member = members.get(path);
      if (!member) return;
      if (member.size > maxBytes) throw invalid();
      const content = decoded.get(path) ?? read(member, maxBytes);
      decoded.set(path, content);
      return { path, bytes: content };
    },
    get(reference: string, maxBytes: number, fromPath?: string) {
      if (/^[\/]|[\\\x00-\x1f:#?]/.test(reference)) return;
      const base = fromPath ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) : directory;
      const path = memberPath(base + reference);
      return path ? this.readPath(path, maxBytes) : undefined;
    },
  };
}
