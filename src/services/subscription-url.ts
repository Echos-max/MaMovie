import { splitPlaylistAddress } from './playlist-headers';

export function normalizeSubscriptionUrl(value: string): string {
  const input = splitPlaylistAddress(value.trim());

  let parsed: URL;

  try {
    parsed = new URL(input.address);
  } catch {
    throw new Error('请输入有效的订阅地址。');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('订阅地址只支持 HTTP 或 HTTPS。');
  }

  parsed.hash = '';

  const options = Object.entries(input.headers).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, content]) => `${key}=${encodeURIComponent(content)}`);
  return parsed.href + (options.length ? '|' + options.join('&') : '');
}

export function readSubscriptionShareLink(value: string): { url: string; name?: string } | null {
  try {
    const link = new URL(value.trim());
    if (!['marcomovie:', 'yingxia:'].includes(link.protocol) ||
        !(link.hostname === 'import' && ['', '/'].includes(link.pathname) || !link.hostname && link.pathname === '/import') ||
        link.username || link.password || link.port || link.searchParams.has('type')) return null;
    const addresses = link.searchParams.getAll('url');
    if (addresses.length !== 1 || addresses[0].length > 8192) return null;
    const url = normalizeSubscriptionUrl(addresses[0]);
    const address = new URL(url);
    if (address.username || address.password) return null;
    const name = link.searchParams.get('name')?.trim().slice(0, 100);
    return { url, name: name || undefined };
  } catch { return null; }
}

export function makeSubscriptionShareLink(value: string, name: string): string {
  const link = new URL('marcomovie://import');
  link.searchParams.set('url', normalizeSubscriptionUrl(value));
  if (name.trim()) link.searchParams.set('name', name.trim().slice(0, 100));
  if (!readSubscriptionShareLink(link.href)) throw new Error('此订阅地址无法生成分享链接。');
  return link.href;
}

export function subscriptionImportRoute(path: string): string {
  const normalized = /^\/?import(?:[/?]|$)/i.test(path) ? 'marcomovie://' + path.replace(/^\//, '') : path;
  const request = readSubscriptionShareLink(normalized);
  if (!request) return path;
  const params = new URLSearchParams({ importUrl: request.url });
  if (request.name) params.set('importName', request.name);
  return '/add-subscription?' + params.toString();
}
