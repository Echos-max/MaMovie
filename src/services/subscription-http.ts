export const subscriptionUserAgent = 'okhttp/3.12.13';
const rawHost = 'raw.githubusercontent.com';

export function sourceFileUrl(input: URL): URL {
  if (input.protocol !== 'https:' || input.username || input.password || input.port || input.hostname !== 'github.com') {
    return input;
  }
  const match = /^\/([\w.-]+)\/([\w.-]+)\/(?:blob|raw)\/(.+)$/.exec(input.pathname);
  if (!match) return input;
  return new URL(`https://${rawHost}/${match[1]}/${match[2]}/${match[3]}${input.search}`);
}

function publicMirror(file: URL) {
  if (file.protocol !== 'https:' || file.hostname !== rawHost || file.port || file.username || file.password || file.search) return;
  const match = /^\/([\w.-]+)\/([\w.-]+)\/(?:refs\/(?:heads|tags)\/)?([\w.-]+)\/(.+)$/.exec(file.pathname);
  if (!match || match.slice(1, 4).some(part => part === '.' || part === '..')) return;
  return `https://cdn.jsdelivr.net/gh/${match[1]}/${match[2]}@${match[3]}/${match[4]}`;
}

function requiresSecureConnection(error: unknown): boolean {
  return error instanceof Error && (
    (error as Error & { code?: unknown }).code === -1022 ||
    /App Transport Security/i.test(error.message)
  );
}

function retryableNetworkError(error: unknown) {
  return error instanceof Error &&
    !/certificate|证书|SSL|TLS|unauthori[sz]ed|forbidden/i.test(error.message) &&
    (error.name === 'TypeError' || error.name === 'AbortError' || /network|timed? ?out|connect|DNS/i.test(error.message));
}

export async function fetchSourceFile<T>(
  input: URL, headers: Record<string, string>, signal: AbortSignal,
  read: (response: Response, origin: string) => Promise<T>,
): Promise<T> {
  const publicDelivery = Object.keys(headers).every(name => /^(?:accept|user-agent)$/i.test(name));
  const source = publicDelivery ? sourceFileUrl(input) : input;
  const mirror = publicDelivery ? publicMirror(source) : undefined;
  const request = (url: string, requestSignal = signal) => fetch(url, {
    method: 'GET', headers, signal: requestSignal, credentials: 'omit',
  });
  let address = source.href;
  if (!mirror) {
    const response = await request(address).catch(error => {
      if (source.protocol !== 'http:' || !requiresSecureConnection(error)) throw error;
      address = source.href.replace(/^http:/i, 'https:');
      return request(address);
    });
    return read(response, response.url || address);
  }

  // Keep a part of the request budget for delivery over the public CDN.
  const primary = new AbortController();
  const abort = () => primary.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 6_000);
  try {
    const response = await request(address, primary.signal);
    if (response.ok || !(response.status >= 500 && response.status <= 599)) {
      return await read(response, response.url || address);
    }
    void response.body?.cancel().catch(() => {});
  } catch (error) {
    if (signal.aborted || !retryableNetworkError(error)) throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
  // Relative addresses still belong to the GitHub document.
  return read(await request(mirror), source.href);
}

export function requestSubscription(input: URL, headers: Record<string, string>, signal: AbortSignal, limit: number) {
  return fetchSourceFile(input, headers, signal, async (response, origin) => {
    if (!response.ok) throw new Error(`订阅请求失败，HTTP ${response.status}。`);
    const bytes = await readSubscriptionBytes(response, limit, '订阅文件超过 5 MB，暂不支持导入。');
    return { bytes, origin };
  });
}

export async function readSubscriptionBytes(response: Response, limit: number, oversized: string) {
  if (Number(response.headers.get('content-length')) > limit) throw new Error(oversized);
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new Error(oversized);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new Error(oversized);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
