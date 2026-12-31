// Shared entry-script download contract (independent of any native runtime).
// Response.text() is used for React Native compatibility; size is checked both
// before reading (when advertised) and against the actual UTF-8 source.
import { fetchSourceFile } from '../subscription-http';

export function scriptByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function httpUrl(value: string): URL {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('Spider 脚本只允许使用不含账号密码的 HTTP/HTTPS 地址。');
  }
  return url;
}

export async function downloadSpiderScript(
  entry: URL,
  headers: Record<string, string>,
  label: string,
  maxBytes: number,
  timeoutMs = 15_000,
): Promise<{ script: string; url: URL }> {
  const requested = httpUrl(entry.toString());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchSourceFile(requested, headers, controller.signal, async (response, origin) => {
      if (!response.ok) throw new Error(`${label} 下载失败，HTTP ${response.status}。`);
      const url = httpUrl(origin);
      const tooLarge = () => new Error(`${label} 文件超过 ${maxBytes / 1024 / 1024} MB，暂不加载。`);
      const length = Number(response.headers?.get('content-length') ?? 0);
      if (length > maxBytes) throw tooLarge();
      const script = (await response.text()).replace(/^\uFEFF/, '');
      if (script.length > maxBytes || scriptByteLength(script) > maxBytes) throw tooLarge();
      if (!script.trim()) throw new Error(`${label} 文件为空。`);
      if (/^\s*<(?:!doctype|html)\b/i.test(script)) throw new Error(`${label} 地址返回了 HTML 页面。`);
      return { script, url };
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`${label} 下载超时。`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
